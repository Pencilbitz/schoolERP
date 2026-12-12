/**
 * Stage "before 00" — create the tenant the running-school seed fills.
 *
 * The stages assume their school already exists with its current year
 * (`seed-10-demo-schools.mjs` made DEMOSCH01–10). This makes any other code the
 * same way the platform does: the `schools` insert trigger seeds the roles,
 * settings and trial subscription; the current academic year is added beside
 * it, active and open for admission. 00-core then creates the principal's login
 * — which may be a real mailbox (PRINCIPAL_EMAIL) — and links it to the
 * Principal's staff record.
 *
 * Refuses, rather than repairs, when PRINCIPAL_EMAIL already belongs to someone
 * else: 00-core would move its profile into this school, which must never
 * happen to a platform operator or another school's user. An address with no
 * school is adopted as it is: its password and its signed-in sessions (the
 * person's phone app included) are never touched (see `sessionFor` in lib.mjs).
 *
 *   SCHOOL=DEMOSCHOOL SCHOOL_NAME="Demo Public School" \
 *   PRINCIPAL_EMAIL=info@example.in node scripts/seed-running-school/create-school.mjs
 *
 * Re-runnable: an existing school with this code is reused.
 */
import { LOGINS, SCHOOL_CODE, YEARS, banner, db, must } from './lib.mjs';

const NAME = process.env.SCHOOL_NAME;
if (!NAME) {
  console.error('Set SCHOOL_NAME (and SCHOOL) — the code and name of the school to create.');
  process.exit(1);
}

async function findUser(email) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit || data.users.length < 1000) return hit ?? null;
  }
}

async function main() {
  banner(`create ${SCHOOL_CODE}`);
  let school = must('find school', await db.from('schools').select('id, name, code').eq('code', SCHOOL_CODE).maybeSingle());

  // Who the principal's login would be — checked before anything is written.
  const email = LOGINS.principal.email;
  const user = await findUser(email);
  if (user) {
    const profile = must('profile', await db.from('profiles').select('role, school_id').eq('id', user.id).maybeSingle());
    const members = must('memberships', await db.from('school_members').select('school_id').eq('user_id', user.id));
    const elsewhere = [profile?.school_id, ...members.map((m) => m.school_id)].filter((s) => s && s !== school?.id);
    if (profile?.role === 'super_admin' || elsewhere.length) {
      console.error(
        `✗ ${email} already exists (role ${profile?.role ?? 'none'}, ${elsewhere.length} other school(s)). ` +
          'Refusing: the seed would move it into this school. Use another PRINCIPAL_EMAIL.',
      );
      process.exit(2);
    }
    console.log(`· ${email} exists with no other school — 00-core will adopt it and leave its password alone`);
  } else {
    console.log(`· ${email} is free — 00-core will create it`);
  }

  if (school) {
    console.log(`· ${SCHOOL_CODE} already exists (${school.name}) — reused`);
  } else {
    // The insert trigger seeds roles, settings and a trial subscription.
    school = must(
      `create ${SCHOOL_CODE}`,
      await db
        .from('schools')
        .insert({
          name: NAME,
          code: SCHOOL_CODE,
          boards: ['CBSE'],
          academic_year: YEARS.current.name,
          address: 'Bengaluru',
          created_at: '2025-02-01T05:30:00Z',
        })
        .select('id, name, code')
        .single(),
    );
    console.log(`✓ created ${SCHOOL_CODE} — ${NAME}`);
  }

  const sessions = must('sessions', await db.from('academic_sessions').select('id, name').eq('school_id', school.id));
  if (!sessions.some((s) => s.name === YEARS.current.name)) {
    must(
      'current year',
      await db.from('academic_sessions').insert({
        school_id: school.id,
        name: YEARS.current.name,
        start_date: YEARS.current.start,
        end_date: YEARS.current.end,
        is_active: true,
        admission_enabled: true,
        created_at: '2026-02-15T05:30:00Z',
      }),
    );
    console.log(`✓ ${YEARS.current.name} added (active, admission open)`);
  } else {
    console.log(`· ${YEARS.current.name} already there`);
  }
  console.log(`\nNext: SCHOOL=${SCHOOL_CODE} node scripts/seed-running-school/run-all.mjs`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
