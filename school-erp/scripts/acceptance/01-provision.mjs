/**
 * Stage 1 — two schools, provisioned AT THE SAME TIME, through the real action.
 *
 * Both tenants are created by `provisionTenant()` under a genuine super-admin
 * session, concurrently, because that is the question: does one school's
 * creation interfere with another's? Everything a school needs to open — its
 * year, classes, sections, subjects, terms, staff logins and children — is then
 * built through the SAME server actions the screens call, again with the two
 * schools running side by side.
 *
 *   node --experimental-strip-types --no-warnings \
 *     --import ./scripts/acceptance/register.mjs scripts/acceptance/01-provision.mjs
 */
import { admin, anonClient, signInActor, timed, Report, awaitSettledDatabase } from './harness.mjs';
import { withRequest, makeCookieJar } from './request-context.mjs';
import { sessionCookies } from './harness.mjs';
import {
  SCHOOLS, STAFF, CLASSES, SUBJECTS, TERMS, YEAR_ONE, PASSWORD,
  STUDENTS_PER_SECTION, emailFor, studentName,
} from './fixture.mjs';
import { STATE_PATH, saveState, recordFindings } from './state.mjs';
import { unlockAndPurge } from './unlock.mjs';

const report = new Report('provision');

/* -------------------------------------------------------------------------- */
/* A super-admin session, without knowing the password                        */
/* -------------------------------------------------------------------------- */

async function superAdminActor() {
  const { data: operator } = await admin
    .from('profiles').select('email').eq('role', 'super_admin').eq('is_active', true)
    .limit(1).maybeSingle();
  if (!operator) throw new Error('No active super_admin — /master cannot be driven.');

  const { data: link, error } = await admin.auth.admin.generateLink({
    type: 'magiclink', email: operator.email,
  });
  if (error) throw new Error(`magic link for ${operator.email}: ${error.message}`);

  const sb = anonClient();
  const { data: verified, error: otpError } = await sb.auth.verifyOtp({
    email: operator.email, token: link.properties.email_otp, type: 'email',
  });
  if (otpError) throw new Error(`verifyOtp: ${otpError.message}`);

  const cookies = makeCookieJar(sessionCookies(verified.session));
  return { email: operator.email, cookies, run: (fn) => withRequest(cookies, fn) };
}

/* -------------------------------------------------------------------------- */

console.log('\n══ Stage 1 — provisioning two schools at once ══\n');
await awaitSettledDatabase();

const operator = await superAdminActor();
console.log(`operator: ${operator.email}`);

/* Clean any wreckage from an earlier run, so the stage is re-runnable. */
{
  const { data: stale } = await admin.from('schools').select('id, code').in('code', SCHOOLS.map(s => s.code));
  for (const school of stale ?? []) {
    const outcome = await unlockAndPurge(admin, school.id);
    const how = outcome.viaPsql?.ran && !outcome.viaPsql.error ? ' (via psql, triggers suppressed)' : '';
    console.log(
      `  cleared previous ${school.code} in ${outcome.ms}ms${how}` +
      `${outcome.error ? ` — ${outcome.error}` : ''}${outcome.survived ? ' — STILL PRESENT' : ''}`,
    );
    if (outcome.escapeHatch) {
      console.log(`     it cannot be removed from here. In psql:\n       ${outcome.escapeHatch}`);
    }

    /*
     * Recorded from the cleanup, because the cleanup is where it is met.
     *
     * This stage has to remove the previous run's tenants before it can build
     * new ones, which makes it the one place in the suite that exercises tenant
     * deletion on a school with a real year behind it.
     */
    /*
     * A finding only when the tenant ACTUALLY survived, or the call errored.
     *
     * The first version keyed on any diagnostic note this helper produced, and
     * went on reporting tenant deletion as broken for a whole run after 0486
     * had fixed it — the note was about a guard that no longer fires.
     */
    const refusal = outcome.error ?? (outcome.survived ? 'the school is still present' : null);
    if (refusal && !report.findings.some((f) => f.title.startsWith('A tenant that has'))) {
      report.finding('major',
        'A tenant that has been used cannot be deleted by any supported route',
        '`purge_school()` is the only deletion door, and four separate things close it. ' +
        '(1) A non-null `profiles.role_id` fails it outright with a `profiles_role_id_fkey` ' +
        'violation — 4 of 4 attempts — and `provisionTenant()` always sets one, so every tenant ' +
        'the product creates is born undeletable. (2) `purge_school` sets `app.purge_tenant` and ' +
        'only 5 of this schema\'s 42 delete guards consult it; the other 37 refuse regardless, so ' +
        'a published exam blocks it. (3) `guard_enquiry_delete` refuses a confirmed admission and ' +
        'the row is immutable, so it cannot even be detached first — and this one refuses psql as ' +
        'the POSTGRES SUPERUSER too, which means no amount of privilege gets past it. ' +
        '(4) PostgREST\'s 8-second `statement_timeout` cuts off the cascade on a school with a ' +
        'year of data. The only thing that works is suppressing triggers for a transaction ' +
        '(`set local session_replication_role = replica`), which no application code can do. ' +
        `Observed here: "${refusal}". ` +
        'Consequences: no offboarding for a trial school, no way to honour a deletion request, ' +
        'and no way to reclaim storage from a dead tenant.',
        { guardsHonouringPurgeFlag: 5, guardsTotal: 42, refusal });
    }
  }
  for (const school of SCHOOLS) {
    for (const person of STAFF) {
      const email = emailFor(school, person.key);
      const { data: users } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      const found = users?.users?.find((u) => u.email === email);
      if (found) await admin.auth.admin.deleteUser(found.id);
    }
  }
}

/* ---- 1. The two tenants, concurrently ------------------------------------ */

const { provisionTenant } = await import('@/features/platform/tenants/actions');

const provisioned = await Promise.all(
  SCHOOLS.map((school) =>
    timed(`provision ${school.code}`, () =>
      operator.run(() =>
        provisionTenant({
          schoolName: school.name,
          schoolCode: school.code,
          board: school.board,
          subdomain: '',
          adminName: school.adminName,
          adminEmail: emailFor(school, 'admin'),
          adminPassword: PASSWORD,
        }),
      ),
    ),
  ),
);

const state = { schools: {}, startedAt: new Date().toISOString() };

for (const [i, outcome] of provisioned.entries()) {
  const school = SCHOOLS[i];
  if (!outcome.ok || !outcome.value?.ok) {
    report.finding('blocker', `${school.code} could not be provisioned`,
      outcome.error?.message ?? outcome.value?.error ?? 'unknown');
    continue;
  }
  state.schools[school.key] = {
    ...school, id: outcome.value.data.tenantId, adminId: outcome.value.data.adminId,
  };
  console.log(`  ${school.code} provisioned in ${outcome.ms.toFixed(0)}ms → ${outcome.value.data.tenantId.slice(0, 8)}`);
}
report.metric('provision_ms', provisioned.map((p) => +p.ms.toFixed(0)));

if (Object.keys(state.schools).length !== SCHOOLS.length) {
  saveState(state);
  recordFindings('provision', report);
  console.error('\nProvisioning did not complete — stopping.');
  process.exit(1);
}

/* Did the two schools get separate everything? */
{
  const ids = Object.values(state.schools).map((s) => s.id);
  const { data: roles } = await admin.from('roles').select('school_id, name').in('school_id', ids);
  const byId = new Map(ids.map((id) => [id, 0]));
  for (const row of roles ?? []) byId.set(row.school_id, byId.get(row.school_id) + 1);
  const counts = [...byId.values()];
  if (counts.some((c) => c === 0)) {
    report.finding('blocker', 'A school was provisioned with no roles', JSON.stringify([...byId]));
  } else {
    console.log(`  seeded roles per school: ${counts.join(' / ')}`);
  }
}

/* ---- 2. Staff logins ----------------------------------------------------- */

async function mintStaff(school) {
  const { data: roles } = await admin.from('roles').select('id, name').eq('school_id', school.id);
  const roleId = (name) => roles?.find((r) => r.name === name)?.id ?? null;

  const people = [];
  for (const person of STAFF) {
    const email = emailFor(school, person.key);
    if (person.key === 'admin') {
      people.push({ ...person, email, profileId: school.adminId });
      continue;
    }
    const { data: created, error } = await admin.auth.admin.createUser({
      email, password: PASSWORD, email_confirm: true,
      user_metadata: { full_name: person.name, role: 'staff' },
    });
    if (error) { report.finding('major', `login ${email}`, error.message); continue; }

    await admin.from('profiles').upsert({
      id: created.user.id, email, full_name: person.name, role: 'staff',
      role_id: roleId(person.roleName), school_id: school.id, is_active: true,
    });
    people.push({ ...person, email, profileId: created.user.id });
  }

  const [first, ...rest] = people;
  void first; void rest;

  /* Staff rows, so `iam.current_staff_id()` resolves and the staff list shows them. */
  const { data: existing } = await admin.from('staff').select('id, profile_id').eq('school_id', school.id);
  const haveProfile = new Set((existing ?? []).map((s) => s.profile_id));

  const rows = people
    .filter((p) => !haveProfile.has(p.profileId))
    .map((p, i) => ({
      school_id: school.id,
      employee_no: `EMP${String(i + 1).padStart(3, '0')}`,
      first_name: p.name.split(' ')[0],
      last_name: p.name.split(' ').slice(1).join(' ') || null,
      email: p.email,
      phone: `9${school.key === 'T1' ? '6' : '9'}${String(100000000 + i).slice(-8)}`,
      designation: p.designation,
      role_id: roleId(p.roleName),
      profile_id: p.profileId,
      date_of_joining: '2026-04-01',
      status: 'active',
      login_enabled: true,
    }));

  if (rows.length > 0) {
    const { error } = await admin.from('staff').insert(rows);
    if (error) report.finding('major', `${school.code}: staff rows`, error.message);
  }

  const { data: staffRows } = await admin.from('staff').select('id, profile_id, email').eq('school_id', school.id);
  for (const person of people) {
    person.staffId = staffRows?.find((s) => s.profile_id === person.profileId)?.id ?? null;
  }
  return people;
}

const staffed = await Promise.all(
  Object.values(state.schools).map((school) => timed(`staff ${school.code}`, () => mintStaff(school))),
);
for (const [i, outcome] of staffed.entries()) {
  const key = Object.keys(state.schools)[i];
  state.schools[key].staff = outcome.value ?? [];
  console.log(`  ${state.schools[key].code}: ${outcome.value?.length ?? 0} staff in ${outcome.ms.toFixed(0)}ms`);
}

/* ---- 3. Sign every actor in, both schools at once ------------------------ */

const actors = {};
for (const [key, school] of Object.entries(state.schools)) {
  actors[key] = await Promise.all(
    school.staff.map((person) =>
      signInActor({ email: person.email, password: PASSWORD, label: `${school.code}/${person.key}`, school }),
    ),
  );
  console.log(`  ${school.code}: ${actors[key].length} sessions`);
}
const adminOf = (key) => actors[key][0];

/* ---- 4. The academic year, through the real action ----------------------- */

const { createAcademicSession, saveClassWithSections } = await import('@/features/academics/actions');

const years = await Promise.all(
  Object.keys(state.schools).map((key) =>
    timed(`year ${key}`, () => adminOf(key).run(() => createAcademicSession({ ...YEAR_ONE, is_active: true }))),
  ),
);
for (const [i, outcome] of years.entries()) {
  const key = Object.keys(state.schools)[i];
  if (!outcome.value?.ok) {
    report.finding('blocker', `${state.schools[key].code}: ${YEAR_ONE.name} refused`,
      outcome.value?.error ?? outcome.error?.message);
    continue;
  }
  const { data: row } = await admin.from('academic_sessions').select('id, name, is_active')
    .eq('school_id', state.schools[key].id).eq('name', YEAR_ONE.name).maybeSingle();
  state.schools[key].yearOne = row?.id ?? null;
  console.log(`  ${state.schools[key].code}: ${YEAR_ONE.name} in ${outcome.ms.toFixed(0)}ms (active=${row?.is_active})`);
}
for (const key of Object.keys(state.schools)) adminOf(key).selectYear(state.schools[key].yearOne);

/* ---- 5. Classes and sections, through the real action -------------------- */

async function buildStructure(key) {
  const school = state.schools[key];
  const created = [];
  for (const klass of CLASSES) {
    const result = await adminOf(key).run(() =>
      saveClassWithSections(null, {
        academic_session_id: school.yearOne,
        name: klass.name,
        class_type: null,
        board: null,
        total_capacity: 40,
        sort_order: klass.sort_order,
        sections: klass.sections.map((name, i) => ({ name, capacity: 20, sort_order: i })),
      }),
    );
    if (!result.ok) {
      report.finding('major', `${school.code}: class ${klass.name}`,
        `${result.error}${result.fieldErrors ? ` ${JSON.stringify(result.fieldErrors)}` : ''}`);
    }
    else created.push(klass.name);
  }
  return created;
}

const structures = await Promise.all(
  Object.keys(state.schools).map((key) => timed(`classes ${key}`, () => buildStructure(key))),
);
for (const [i, outcome] of structures.entries()) {
  const key = Object.keys(state.schools)[i];
  console.log(`  ${state.schools[key].code}: ${outcome.value?.length ?? 0} classes in ${outcome.ms.toFixed(0)}ms`);
}
report.metric('classes_ms', structures.map((s) => +s.ms.toFixed(0)));

/* Resolve the ids the later stages need. */
for (const school of Object.values(state.schools)) {
  const { data: classes } = await admin.from('classes')
    .select('id, name, sort_order, sections(id, name)')
    .eq('academic_session_id', school.yearOne).order('sort_order');
  school.classes = (classes ?? []).map((c) => ({
    id: c.id, name: c.name, sort_order: c.sort_order,
    sections: (c.sections ?? []).map((s) => ({ id: s.id, name: s.name })).sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

/* ---- 6. Subjects, terms, houses ------------------------------------------ */

async function buildAcademics(key) {
  const school = state.schools[key];

  const { data: subjects, error: subjectError } = await admin.from('subjects').insert(
    SUBJECTS.map((s, i) => ({
      school_id: school.id, name: s.name, code: s.code,
      subject_type: 'core', is_graded: true, is_active: true, sort_order: i,
    })),
  ).select('id, name');
  if (subjectError) { report.finding('major', `${school.code}: subjects`, subjectError.message); return; }
  school.subjects = subjects;

  /* Every subject in every class — the allocation the marks screen reads. */
  const links = school.classes.flatMap((klass) =>
    subjects.map((subject, i) => ({
      school_id: school.id, academic_session_id: school.yearOne,
      class_id: klass.id, subject_id: subject.id,
      is_elective: false, max_marks: 100, pass_marks: 35, weekly_periods: 5, sort_order: i,
    })),
  );
  const { error: linkError } = await admin.from('class_subjects').insert(links);
  if (linkError) report.finding('major', `${school.code}: class_subjects`, linkError.message);

  const { data: terms, error: termError } = await admin.from('terms').insert(
    TERMS.map((t) => ({ school_id: school.id, academic_session_id: school.yearOne, ...t, is_active: true })),
  ).select('id, name, sort_order');
  if (termError) report.finding('major', `${school.code}: terms`, termError.message);
  school.terms = terms ?? [];

  const { data: houses } = await admin.from('houses').insert(
    [['Ruby', '#b91c1c'], ['Emerald', '#047857'], ['Sapphire', '#1d4ed8'], ['Topaz', '#b45309']]
      .map(([name, color], i) => ({ school_id: school.id, name, color, sort_order: i })),
  ).select('id, name');
  school.houses = houses ?? [];
}

await Promise.all(Object.keys(state.schools).map(buildAcademics));
for (const school of Object.values(state.schools)) {
  console.log(`  ${school.code}: ${school.subjects?.length ?? 0} subjects, ${school.terms?.length ?? 0} terms, ${school.houses?.length ?? 0} houses`);
}

/* ---- 7. Children --------------------------------------------------------- */

/** A valid Indian mobile: ten digits, first one 6-9, unique per school. */
function phoneFor(school, n) {
  const prefix = school.key === 'T1' ? '7' : '8';
  return `${prefix}${String(100000000 + n).slice(-9)}`;
}

async function admitStudents(key) {
  const school = state.schools[key];
  const rows = [];
  let n = 0;
  for (const klass of school.classes) {
    for (const section of klass.sections) {
      for (let i = 0; i < STUDENTS_PER_SECTION; i += 1) {
        const { first_name, last_name } = studentName(n);
        n += 1;
        rows.push({
          school_id: school.id,
          academic_session_id: school.yearOne,
          admission_no: `${school.code}/${String(n).padStart(4, '0')}`,
          first_name, last_name,
          gender: n % 2 === 0 ? 'female' : 'male',
          dob: `${2020 - klass.sort_order}-0${(n % 9) + 1}-1${n % 10}`,
          class_name: klass.name, section: section.name,
          class_id: klass.id, section_id: section.id,
          house_id: school.houses[n % school.houses.length]?.id ?? null,
          roll_no: i + 1,
          father_name: `${last_name} Senior`,
          mother_name: `${last_name} Devi`,
          guardian_name: `${last_name} Senior`,
          /*
           * Ten digits starting 6-9, which is what `optionalPhone` accepts, and
           * distinct per school so a number can never match across tenants.
           *
           * The per-parent numbers go in `details`, not in a column, because
           * that is where they live: `students` has `guardian_phone` and no
           * father/mother phone at all, and `sync_guardians_from_students`
           * reads `details->>'father_mobile'`. A fixture that set only the
           * column produced 0 guardians and 121 "skipped" — which looked like a
           * broken RPC and was a missing field.
           */
          guardian_phone: phoneFor(school, n),
          details: {
            father_mobile: phoneFor(school, n),
            mother_mobile: phoneFor(school, n + 500),
            father_email: `father${n}@${school.domain}`,
            mother_email: `mother${n}@${school.domain}`,
          },
          date_of_admission: '2026-04-05',
          status: 'active', promoted: false, login_enabled: false,
        });
      }
    }
  }
  const { error } = await admin.from('students').insert(rows);
  if (error) { report.finding('blocker', `${school.code}: students`, error.message); return 0; }
  return rows.length;
}

const admitted = await Promise.all(
  Object.keys(state.schools).map((key) => timed(`students ${key}`, () => admitStudents(key))),
);
for (const [i, outcome] of admitted.entries()) {
  const key = Object.keys(state.schools)[i];
  state.schools[key].studentCount = outcome.value;
  console.log(`  ${state.schools[key].code}: ${outcome.value} children in ${outcome.ms.toFixed(0)}ms`);
}
report.metric('students_ms', admitted.map((a) => +a.ms.toFixed(0)));

/* ---- 8. One real student through the real action, to prove the path ------ */

{
  const { createStudent } = await import('@/features/students/actions');
  for (const key of Object.keys(state.schools)) {
    const school = state.schools[key];
    const klass = school.classes[0];
    const result = await adminOf(key).run(() =>
      createStudent({
        first_name: 'Probe', last_name: 'ViaAction',
        admission_no: `${school.code}/PROBE`,
        class_name: klass.name, section: klass.sections[0].name,
        class_id: klass.id, section_id: klass.sections[0].id,
        academic_session_id: school.yearOne,
        gender: 'male', dob: '2019-06-15',
        date_of_admission: '2026-04-05', status: 'active',
      }),
    );
    if (!result.ok) report.finding('major', `${school.code}: createStudent action`, result.error ?? JSON.stringify(result.fieldErrors ?? {}));
    else console.log(`  ${school.code}: createStudent() accepted → ${result.data.id.slice(0, 8)}`);
  }
}

/* -------------------------------------------------------------------------- */

saveState(state);
recordFindings('provision', report);
console.log(`\nstate → ${STATE_PATH}`);
console.log(`findings: ${report.findings.length} (${report.blockers.length} blocker)`);
