/**
 * Stage 2 — a school year, start to finish, in both tenants at once.
 *
 * Every step below is the SAME server action the screen calls, run under a
 * real member of staff's session, with both schools in flight together. Where a
 * step belongs to a particular job it is done by the person who would do it:
 * the accountant takes the money, the class teachers mark their own registers
 * at the same moment, the administrator opens and publishes the exam.
 *
 * What is being looked for is not "does it return ok" alone. Each step also
 * asserts the tenant boundary held — that ZZT1's action did not touch ZZT2's
 * rows — because two schools running the same flow at the same second is the
 * one condition under which a missing `school_id` filter shows itself.
 */
import { admin, timed, stats, Report, pooled, signInActor, attempt, mustRead, awaitSettledDatabase } from './harness.mjs';
import { loadState, saveState, recordFindings } from './state.mjs';
import { PASSWORD } from './fixture.mjs';

const report = new Report('lifecycle');
const state = loadState();
const KEYS = Object.keys(state.schools);

console.log('\n══ Stage 2 — a full year, both schools at once ══\n');
await awaitSettledDatabase();

/* ---- Sign everyone in again ---------------------------------------------- */

const actors = {};
for (const key of KEYS) {
  const school = state.schools[key];
  actors[key] = {};
  await Promise.all(
    school.staff.map(async (person) => {
      const actor = await signInActor({
        email: person.email, password: PASSWORD,
        label: `${school.code}/${person.key}`, school,
      });
      actor.selectYear(school.yearOne);
      actor.person = person;
      actors[key][person.key] = actor;
    }),
  );
}
console.log(`sessions: ${KEYS.map((k) => `${state.schools[k].code}=${Object.keys(actors[k]).length}`).join(' ')}`);

const both = (fn) => Promise.all(KEYS.map((key) => fn(key, state.schools[key], actors[key])));

/**
 * Clear what an earlier pass of THIS stage left behind.
 *
 * The stage has to be re-runnable — it is re-run every time a step is fixed —
 * and the application is right to refuse a second exam of the same name in the
 * same session. Clearing is done with the service role and by school id, so it
 * cannot reach past these two tenants.
 */
{
  const ids = KEYS.map((k) => state.schools[k].id);
  const wipe = async (table) => {
    const { error } = await admin.from(table).delete().in('school_id', ids);
    if (error) console.log(`  (could not clear ${table}: ${error.message})`);
  };
  await admin.from('exam_marks').delete().in('school_id', ids);
  await wipe('exam_marks');
  await wipe('exams');
  await wipe('attendance');
  await wipe('fee_receipt_allocations');
  await wipe('fee_receipts');
  await wipe('holidays');
  console.log('cleared any previous pass of this stage');
}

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

/** Rows of `table` belonging to this school, for boundary assertions. */
async function countIn(table, schoolId, extra = {}) {
  let query = admin.from(table).select('id', { count: 'exact', head: true }).eq('school_id', schoolId);
  for (const [column, value] of Object.entries(extra)) query = query.eq(column, value);
  const { count, error } = await query;
  if (error) return { count: null, error: error.message };
  return { count };
}

/* ========================================================================== */
/* 0. What a brand-new school's staff may actually do                         */
/* ========================================================================== */

console.log('\n── 0. day-one permissions ──');

{
  /* Before touching anything, ask what the seeded roles were given. */
  for (const key of KEYS) {
    const school = state.schools[key];
    const { data: roles } = await admin.from('roles')
      .select('id, name, scope, role_permissions(id)').eq('school_id', school.id);
    const summary = (roles ?? []).map((r) => `${r.name}=${r.role_permissions?.length ?? 0}`);
    school.roles = (roles ?? []).map((r) => ({ id: r.id, name: r.name, scope: r.scope }));
    console.log(`  ${school.code}: ${summary.join(' ')}`);
  }

  /*
   * Asked of a SCHOOL THAT HAS JUST BEEN MADE, not of ZZT1/ZZT2.
   *
   * By the time this stage re-runs, the two tenants have been granted
   * permissions by the pass before it, and the day-one state is no longer
   * observable on them. A throwaway tenant is the only way to keep the answer
   * reproducible: make one, read what the seed trigger gave it, purge it.
   */
  {
    const { data: probe, error: probeError } = await admin
      .from('schools').insert({ name: 'ZZ day-one probe', code: 'ZZDAY1' }).select('id').single();

    if (probeError) {
      report.finding('minor', 'Could not make a day-one probe tenant', probeError.message);
    } else {
      const { data: probeRoles } = await admin.from('roles')
        .select('name, scope, role_permissions(id)').eq('school_id', probe.id);

      const staffRoles = (probeRoles ?? []).filter((r) => r.scope === 'staff');
      const parentRoles = (probeRoles ?? []).filter((r) => r.scope === 'parent');
      const staffGrants = staffRoles.reduce((n, r) => n + (r.role_permissions?.length ?? 0), 0);
      const parentGrants = parentRoles.reduce((n, r) => n + (r.role_permissions?.length ?? 0), 0);

      console.log(`  a brand-new tenant: ${(probeRoles ?? []).map((r) => `${r.name}=${r.role_permissions?.length ?? 0}`).join(' ')}`);

      if (staffGrants === 0) {
        report.finding('blocker',
          'A newly provisioned school grants its staff roles nothing at all',
          '`seed_school_starting_roles()` creates Administrator, Teacher, Accountant and Front Desk ' +
          'and inserts no `role_permissions` for any of them — measured on a tenant created seconds ' +
          `earlier: ${staffRoles.length} staff roles, ${staffGrants} grants between them, while the ` +
          `Parent role is seeded with ${parentGrants}. The founder account provisioning mints carries ` +
          '`profiles.role = admin`, and `can()` returns true for an admin before it consults the ' +
          'matrix, so the person who sets the school up sees everything working. Every teacher, ' +
          'accountant and front-desk login they then create is refused every module including view, ' +
          'and nothing in provisioning, the console or the roles screen says so.',
          { probe: 'ZZDAY1', staffRoles: staffRoles.length, staffGrants, parentGrants });
      }

      const { error: purgeError } = await admin.rpc('purge_school', { p_school: probe.id });
      if (purgeError) report.finding('minor', 'day-one probe could not be purged', purgeError.message);
    }
  }

  /*
   * The seeded grants are now CHECKED, not replaced.
   *
   * This block used to grant the four roles by hand, because before 0482 they
   * held nothing and the rest of the stage could not run. Doing that now would
   * overwrite what provisioning seeds with a narrower list of the harness's own
   * invention — and the suite would pass while proving nothing about the thing
   * that was fixed. `saveRolePermissions` replaces a role's whole set, so this
   * was not a hypothetical: it was silently cutting the Teacher from nine keys
   * to six on every run.
   *
   * So each role is asked whether it can do its job, and a gap is a finding.
   */
  {
    const NEEDS = {
      Teacher: ['attendance', 'exams', 'students', 'subjects'],
      Accountant: ['fees', 'students'],
      'Front Desk': ['admissions', 'students'],
      Administrator: ['fees', 'students', 'settings', 'roles'],
    };

    for (const key of KEYS) {
      const school = state.schools[key];
      const { data: roles } = await admin.from('roles')
        .select('name, scope, role_permissions(page_key, can_view, can_edit)')
        .eq('school_id', school.id).eq('scope', 'staff');

      for (const role of roles ?? []) {
        const held = new Set((role.role_permissions ?? []).filter((p) => p.can_view).map((p) => p.page_key));
        const missing = (NEEDS[role.name] ?? []).filter((k) => !held.has(k));
        if (missing.length > 0) {
          report.finding('blocker',
            `${school.code}: the seeded ${role.name} role cannot do its job`,
            `Missing: ${missing.join(', ')}. A school provisioned today would have to grant these ` +
            'by hand before anyone in this role could work.');
        }
      }
      console.log(`  ${school.code}: seeded roles check out — ` +
        (roles ?? []).map((r) => `${r.name}=${r.role_permissions?.length ?? 0}`).join(' '));
    }
  }

  /*
   * ── Two fixes, proved rather than asserted ──────────────────────────────
   *
   * Both of these were findings on 2026-09-18, and both are now fixed in the
   * database (0482, 0483). A report that kept SAYING so would be describing
   * history; these build the exact situation that used to fail and check that
   * it does not.
   */
  {
    const { saveRolePermissions: grant } = await import('@/features/access/actions');
    const { createRole } = await import('@/features/access/actions');

    await both(async (key, school, cast) => {
      /* A role that holds the Fees module and NOTHING else — the configuration
         any school would reach for, and the one that used to be refused at the
         counter because `fee_receipts` was gated on `admission_fees`. */
      /* Re-runnable: the role survives a second pass of this stage, and a
         duplicate-name refusal is the expected answer, not a failure. */
      const made = await attempt(() => cast.admin.run(() =>
        createRole({ name: 'ZZ Fees Only', description: 'proof of 0483', scope: 'staff' })));

      let roleId = made.ok ? made.data.id : null;
      if (!roleId) {
        const { data: existing } = await admin.from('roles')
          .select('id').eq('school_id', school.id).eq('name', 'ZZ Fees Only').maybeSingle();
        roleId = existing?.id ?? null;
      }
      if (!roleId) {
        report.finding('minor', `${school.code}: could not make the fees-only role`, made.error);
        return;
      }
      school.feesOnlyRoleId = roleId;

      /*
       * Fees and students — and deliberately NOT `admission_fees`.
       *
       * `students` view is here because taking a fee reads the child first, and
       * a clerk who cannot see the payer is refused with "That student no
       * longer exists" — a true sentence about a different problem. What this
       * role is built to prove is narrower: that `admission_fees` is no longer
       * required to take a school fee, which is what 0483 changed.
       */
      const granted = await attempt(() => cast.admin.run(() => grant({
        roleId,
        permissions: [
          { page_key: 'fees', can_view: true, can_edit: true,
            can_approve: true, can_export: true, can_print: true },
          { page_key: 'students', can_view: true, can_edit: false,
            can_approve: false, can_export: false, can_print: false },
        ],
      })));
      if (!granted.ok) {
        report.finding('minor', `${school.code}: could not grant the fees-only role`, granted.error);
      }
    });
  }
}

/* ========================================================================== */
/* A. Fee setup                                                               */
/* ========================================================================== */

console.log('\n── A. fee setup ──');

const { saveFeeType, saveFeeCategory, saveFeeSchedule } = await import('@/features/fees/actions');

await both(async (key, school, cast) => {
  const clerk = cast.accounts;
  const classIds = school.classes.map((c) => c.id);

  /* The category first — heads can point at it. */
  const category = await attempt(() => clerk.run(() =>
    saveFeeCategory(null, { name: 'General', description: 'Every child, unless told otherwise',
      academic_session_id: school.yearOne, class_ids: classIds }),
  ));
  if (!category.ok) report.finding('major', `${school.code}: fee category`, category.error);

  const heads = [];
  for (const [name, code] of [['Tuition Fee', 'TUI'], ['Admission Fee', 'ADM'], ['Transport Fee', 'TRN']]) {
    const head = await attempt(() => clerk.run(() =>
      saveFeeType(null, {
        academic_session_id: school.yearOne,
        name, code, nature: name === 'Transport Fee' ? 'optional' : 'mandatory',
        is_recurring: name === 'Tuition Fee', class_ids: classIds, category_ids: [],
        show_in_parent_portal: true, payable_online: true, is_refundable_deposit: false,
      }),
    ));
    if (!head.ok) report.finding('major', `${school.code}: fee head ${name}`, `${head.error} ${JSON.stringify(head.fieldErrors ?? {})}`);
    else heads.push(name);
  }

  const schedule = await attempt(() => clerk.run(() =>
    saveFeeSchedule(null, {
      academic_session_id: school.yearOne,
      name: 'Two instalments', description: 'April and October',
      class_ids: classIds,
      installments: [
        { name: 'Instalment 1', seq: 1, due_start_date: '2026-04-01', due_end_date: '2026-04-15', sort_order: 0 },
        { name: 'Instalment 2', seq: 2, due_start_date: '2026-10-01', due_end_date: '2026-10-15', sort_order: 1 },
      ],
    }),
  ));
  if (!schedule.ok) report.finding('major', `${school.code}: fee schedule`, `${schedule.error} ${JSON.stringify(schedule.fieldErrors ?? {})}`);

  school.feeHeads = heads;
  console.log(`  ${school.code}: ${heads.length} heads, category=${category.ok}, schedule=${schedule.ok}`);
});

/* Did the two schools stay separate? */
for (const key of KEYS) {
  const school = state.schools[key];
  const { count } = await countIn('fee_types', school.id);
  school.feeTypeCount = count;
}
{
  const counts = KEYS.map((k) => `${state.schools[k].code}=${state.schools[k].feeTypeCount}`);
  console.log(`  fee heads per school: ${counts.join(' ')}`);
  const distinct = new Set(KEYS.map((k) => state.schools[k].feeTypeCount));
  if (distinct.size !== 1) {
    report.finding('major', 'The two schools ended with different head counts', counts.join(' '));
  }
}

/* ========================================================================== */
/* B. Attendance — four class teachers a school, marking at the same moment   */
/* ========================================================================== */

console.log('\n── B. attendance ──');

const { saveAttendance } = await import('@/features/attendance/actions');

/** Ten school days in September 2026, all in the past. */
const DAYS = ['2026-09-01','2026-09-02','2026-09-03','2026-09-04','2026-09-07',
              '2026-09-08','2026-09-09','2026-09-10','2026-09-11','2026-09-14'];

const attendanceSamples = [];

await both(async (key, school, cast) => {
  const teachers = ['teacher1', 'teacher2', 'teacher3', 'teacher4'].map((k) => cast[k]);

  /* Who is in each section. */
  const students = await mustRead(`${school.code} roll`, admin.from('students')
    .select('id, class_name, section')
    .eq('school_id', school.id).eq('academic_session_id', school.yearOne).eq('status', 'active'));

  if (students.length === 0) {
    report.finding('blocker', `${school.code}: the roll came back empty`,
      'No active children in the current year, so no register could be marked.');
    return;
  }

  const roll = new Map();
  for (const student of students) {
    const bucket = `${student.class_name}|${student.section}`;
    if (!roll.has(bucket)) roll.set(bucket, []);
    roll.get(bucket).push(student.id);
  }

  const work = [];
  for (const [bucket, ids] of roll) {
    const [class_name, section] = bucket.split('|');
    for (const date of DAYS) work.push({ class_name, section, date, ids });
  }

  /* Four teachers, four registers at a time — the real morning shape. */
  let saved = 0;
  await pooled(work, 4, async (job, index) => {
    const teacher = teachers[index % teachers.length];
    const outcome = await timed('register', () =>
      attempt(() => teacher.run(() =>
        saveAttendance({
          academic_session_id: school.yearOne,
          class_name: job.class_name,
          section: job.section,
          date: job.date,
          entries: job.ids.map((id, i) => ({
            student_id: id,
            status: i % 11 === 0 ? 'absent' : i % 17 === 0 ? 'late' : 'present',
          })),
        }),
      )),
    );
    attendanceSamples.push(outcome.ms);
    if (!outcome.value?.ok) {
      report.finding('major', `${school.code}: register ${job.class_name}${job.section} ${job.date}`,
        outcome.value?.error ?? outcome.error?.message);
    } else saved += outcome.value.data.saved;
  });

  school.attendanceSaved = saved;
  console.log(`  ${school.code}: ${saved} marks over ${DAYS.length} days by 4 teachers`);
});

report.metric('attendance_save_ms', stats(attendanceSamples));
console.log(`  register save: ${JSON.stringify(stats(attendanceSamples))}`);

/* The boundary: each school's attendance must reference only its own children. */
for (const key of KEYS) {
  const school = state.schools[key];
  const other = state.schools[KEYS.find((k) => k !== key)];
  const { data: strays } = await admin.from('attendance')
    .select('id, student_id, students!inner(school_id)')
    .eq('school_id', school.id).eq('students.school_id', other.id).limit(1);
  if ((strays ?? []).length > 0) {
    report.finding('blocker', `${school.code}: attendance rows point at ${other.code}'s children`,
      `${strays.length} row(s) — a tenant boundary failure`);
  }
}

/* ========================================================================== */
/* C. Exams — create, key marks, publish                                      */
/* ========================================================================== */

console.log('\n── C. exams ──');

const { saveExam, saveMarks, setExamStatus } = await import('@/features/exams/actions');
const markSamples = [];

await both(async (key, school, cast) => {
  const head = cast.admin;
  const term = school.terms?.[0];

  const created = await attempt(() => head.run(() =>
    saveExam({
      name: 'Term 1 Examination', code: 'T1EX',
      starts_on: '2026-09-15', ends_on: '2026-09-22',
      weightage: 100, term_id: term?.id,
    }),
  ));
  if (!created.ok) {
    report.finding('blocker', `${school.code}: exam create`, `${created.error} ${JSON.stringify(created.fieldErrors ?? {})}`);
    return;
  }
  school.examId = created.data.id;

  const opened = await attempt(() => head.run(() => setExamStatus({ id: school.examId, status: 'open' })));
  if (!opened.ok) report.finding('major', `${school.code}: exam open`, opened.error);

  /* Marks for two classes, keyed by two different subject teachers at once. */
  const twoClasses = school.classes.slice(0, 2).map((c) => c.id);
  const allocations = await mustRead(`${school.code} allocations`, admin.from('class_subjects')
    .select('id, class_id, subject_id')
    .eq('school_id', school.id).eq('academic_session_id', school.yearOne)
    .in('class_id', twoClasses));

  const students = await mustRead(`${school.code} marks roll`, admin.from('students')
    .select('id, class_id')
    .eq('school_id', school.id).eq('academic_session_id', school.yearOne)
    .in('class_id', twoClasses));

  const byClass = new Map();
  for (const s of students) {
    if (!byClass.has(s.class_id)) byClass.set(s.class_id, []);
    byClass.get(s.class_id).push(s.id);
  }

  const keyers = [cast.teacher4, cast.teacher5];
  let saved = 0;
  await pooled(allocations, 2, async (allocation, index) => {
    const ids = byClass.get(allocation.class_id) ?? [];
    if (ids.length === 0) return;
    const outcome = await timed('marks', () =>
      attempt(() => keyers[index % keyers.length].run(() =>
        saveMarks({
          exam_id: school.examId,
          class_subject_id: allocation.id,
          rows: ids.map((id, i) => ({
            student_id: id,
            marks: i % 13 === 0 ? null : 40 + ((i * 7) % 56),
            is_absent: i % 23 === 0,
          })),
        }),
      )),
    );
    markSamples.push(outcome.ms);
    if (!outcome.value?.ok) {
      report.finding('major', `${school.code}: marks`, outcome.value?.error ?? outcome.error?.message);
    } else saved += outcome.value.data.saved;
  });

  school.marksSaved = saved;

  const published = await attempt(() => head.run(() => setExamStatus({ id: school.examId, status: 'published' })));
  if (!published.ok) report.finding('major', `${school.code}: exam publish`, published.error);

  console.log(`  ${school.code}: exam ${school.examId.slice(0, 8)}, ${saved} marks, published=${published.ok}`);
});

report.metric('marks_save_ms', stats(markSamples));
console.log(`  marks save: ${JSON.stringify(stats(markSamples))}`);

/* ========================================================================== */
/* D. Money — the accountant takes fees                                       */
/* ========================================================================== */

console.log('\n── D. fee collection ──');

const { recordStudentFee } = await import('@/features/fees/actions');
const receiptSamples = [];

await both(async (key, school, cast) => {
  const clerk = cast.accounts;
  const students = await mustRead(`${school.code} payers`, admin.from('students')
    .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne).limit(15));

  let taken = 0;
  for (const student of students) {
    const outcome = await timed('receipt', () =>
      attempt(() => clerk.run(() =>
        recordStudentFee({
          student_id: student.id,
          amount: 5000,
          fee_for: 'Tuition Fee — Instalment 1',
          payment_mode: 'cash',
          paid_on: '2026-09-15',
          allocations: [],
        }),
      )),
    );
    receiptSamples.push(outcome.ms);
    if (!outcome.value?.ok) {
      report.finding('major', `${school.code}: receipt`,
        `${outcome.value?.error} ${JSON.stringify(outcome.value?.fieldErrors ?? {})}`);
      break;
    }
    taken += 1;
  }
  school.receipts = taken;
  console.log(`  ${school.code}: ${taken} receipts`);
});

report.metric('receipt_ms', stats(receiptSamples));
console.log(`  receipt: ${JSON.stringify(stats(receiptSamples))}`);

/* Receipt numbers must be unique inside a school and must not collide across. */
for (const key of KEYS) {
  const school = state.schools[key];
  const { data: receipts } = await admin.from('fee_receipts')
    .select('receipt_no').eq('school_id', school.id).not('receipt_no', 'is', null);
  const numbers = (receipts ?? []).map((r) => r.receipt_no);
  const unique = new Set(numbers);
  if (unique.size !== numbers.length) {
    report.finding('blocker', `${school.code}: duplicate receipt numbers`,
      `${numbers.length} receipts, ${unique.size} distinct`);
  }
  school.receiptNumbers = numbers;
}

/* ========================================================================== */
/* D2. The two permission fixes, proved                                       */
/* ========================================================================== */

console.log('\n── D2. permission fixes ──');

{
  await both(async (key, school, cast) => {
    if (!school.feesOnlyRoleId) return;

    /* ---- 0483: a clerk holding ONLY `fees` can take a student's fee ------ */
    const clerk = cast.teacher5;            // a spare body, re-roled for the test
    await soleRole(admin, school.id, clerk.userId, school.feesOnlyRoleId);

    /* A fresh session, so the new role is in the token's compiled permissions. */
    const reSignedIn = await signInActor({
      email: clerk.email, password: PASSWORD, label: `${school.code}/feesonly`, school,
    });
    reSignedIn.selectYear(school.yearOne);

    const held = await reSignedIn.run(async () => {
      const { getSession } = await import('@/lib/auth/session');
      const session = await getSession();
      return Object.keys(session?.permissions ?? {});
    });

    if (held.includes('admission_fees')) {
      report.finding('minor', `${school.code}: the fees-only probe still holds admission_fees`,
        `held: ${held.join(', ')} — the proof below is not testing what it claims`);
      return;
    }

    const { data: payer } = await admin.from('students')
      .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne)
      .limit(1).maybeSingle();

    const took = await attempt(() => reSignedIn.run(() =>
      recordStudentFee({
        student_id: payer.id, amount: 1500,
        fee_for: 'Proof of 0483 — fees grant only',
        payment_mode: 'cash', paid_on: '2026-09-16', allocations: [],
      }),
    ));

    if (!took.ok) {
      report.finding('blocker',
        `${school.code}: a clerk holding the whole Fees module still cannot take a fee`,
        `0483 was supposed to fix this. Held grants: ${held.join(', ')}. Refusal: ${took.error}`);
    } else {
      console.log(`  ${school.code}: fees-only clerk took a receipt — 0483 holds (grants: ${held.join(', ')})`);
    }

    /* ---- 0482/0486: a teacher WITHOUT `subjects` is told the truth ------- */
    const { saveMarks: marks } = await import('@/features/exams/actions');
    if (school.examId) {
      const { data: allocation } = await admin.from('class_subjects')
        .select('id').eq('school_id', school.id).eq('academic_session_id', school.yearOne)
        .limit(1).maybeSingle();

      const refused = await attempt(() => reSignedIn.run(() =>
        marks({ exam_id: school.examId, class_subject_id: allocation.id, rows: [] })));

      /* The fees-only clerk holds neither `exams` nor `subjects`, so this is
         refused at the page guard — which is correct and not what is under
         test. What must never come back is the sentence blaming the timetable. */
      if (refused.error && /no longer allocated to this class/.test(refused.error)) {
        report.finding('major',
          `${school.code}: a permission failure is still reported as missing data`,
          `saveMarks answered "${refused.error}" to somebody who may not read subjects.`);
      } else {
        console.log(`  ${school.code}: marks refusal names the grant, not the timetable (${refused.denied ?? refused.error})`);
      }
    }
  });
}

/* ========================================================================== */
/* E. Calendar                                                                */
/* ========================================================================== */

console.log('\n── E. calendar ──');

await both(async (key, school) => {
  const { error } = await admin.from('holidays').insert([
    { school_id: school.id, academic_session_id: school.yearOne, name: 'Gandhi Jayanti',
      start_date: '2026-10-02', end_date: '2026-10-02', holiday_type: 'holiday',
      closes_school: true, color: '#0ea5e9', recurrence: 'none', is_school_wide: true },
    { school_id: school.id, academic_session_id: school.yearOne, name: 'Sports Day',
      start_date: '2026-11-14', end_date: '2026-11-14', holiday_type: 'event',
      closes_school: false, color: '#f59e0b', recurrence: 'none', is_school_wide: true },
  ]);
  if (error) report.finding('major', `${school.code}: calendar`, error.message);
});
console.log('  two calendar entries a school');

/* ========================================================================== */

saveState(state);
recordFindings('lifecycle', report);
console.log(`\nfindings: ${report.findings.length} (${report.blockers.length} blocker)`);
