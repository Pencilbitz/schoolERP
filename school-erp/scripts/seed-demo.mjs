/**
 * Demo tenant seeder.
 *
 * Creates a complete, signed-in-able school so the app can be exercised without
 * going through first-run setup by hand: one tenant, four logins across
 * different roles, a session with classes and sections, staff, students,
 * enquiries, a fortnight of attendance and a few notifications.
 *
 * Runs with the service role key, so it bypasses RLS — this is a local
 * development tool, never something to expose to a browser.
 *
 * Idempotent: re-running deletes the demo tenant and rebuilds it, so the demo
 * data never accumulates duplicates.
 *
 *   node scripts/seed-demo.mjs
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

/* -------------------------------------------------------------------------- */
/* Config                                                                      */
/* -------------------------------------------------------------------------- */

const SCHOOL_CODE = 'DEMO01';
const PASSWORD = 'Demo@12345';

const LOGINS = [
  { email: 'admin@demo.school', name: 'Asha Menon', role: 'admin', roleName: 'Administrator' },
  { email: 'teacher@demo.school', name: 'Ravi Kulkarni', role: 'staff', roleName: 'Teacher' },
  { email: 'frontdesk@demo.school', name: 'Neha Iyer', role: 'staff', roleName: 'Front Desk' },
  { email: 'accounts@demo.school', name: 'Vikram Rao', role: 'staff', roleName: 'Accountant' },
];

/* -------------------------------------------------------------------------- */
/* Client                                                                      */
/* -------------------------------------------------------------------------- */

function env() {
  // Read .env.local directly rather than depending on a loader.
  const raw = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
  const values = {};
  for (const line of raw.split('\n')) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match) values[match[1]] = match[2].trim();
  }
  return values;
}

const { NEXT_PUBLIC_SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: KEY } = env();
if (!URL_ || !KEY) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(1);
}

const db = createClient(URL_, KEY, { auth: { persistSession: false } });

/** Throw on error so a broken step fails loudly instead of seeding partial data. */
function check(label, { data, error }) {
  if (error) {
    console.error(`✗ ${label}:`, error.message);
    process.exit(1);
  }
  return data;
}

const iso = (d) => d.toISOString().slice(0, 10);

/* -------------------------------------------------------------------------- */
/* Teardown — makes the script re-runnable                                     */
/* -------------------------------------------------------------------------- */

async function teardown() {
  const { data: existing } = await db.from('schools').select('id').eq('code', SCHOOL_CODE).maybeSingle();

  // Auth users are not covered by the school's cascade, so remove them first.
  const { data: list } = await db.auth.admin.listUsers({ perPage: 1000 });
  for (const user of list?.users ?? []) {
    if (LOGINS.some((l) => l.email === user.email)) {
      await db.auth.admin.deleteUser(user.id);
    }
  }

  if (existing) {
    /*
     * Through `purge_school`, not a plain delete.
     *
     * Every tenant table is ON DELETE CASCADE from `schools`, so a plain delete
     * looked sufficient and was — right up until this seeder grew a fixture that
     * writes to the fee ledger. The money guards refuse a DELETE on their own
     * rows no matter where it comes from, so the cascade was rejected outright:
     *
     *     ✗ delete school: A waiver is never deleted. Withdraw it if it has not
     *       been decided — the record that a fine was written off, and by whom,
     *       is the whole point of it.
     *
     * The effect was worse than a failed teardown. Re-running is the documented
     * way to rebuild this tenant, and from the first run that waived a fine
     * onwards it could not be rebuilt at all — the seeder stopped on its first
     * step, so a DEMO01 that went stale stayed stale, and the six guards that
     * sign in as its logins had nothing to sign in to.
     *
     * 0128 built `purge_school` for exactly this: `security definer`, granted to
     * `service_role` alone, and the only thing that sets `app.purge_tenant`, the
     * flag the money guards honour. Its own comment calls it "the ONLY supported
     * way to remove a tenant".
     */
    check('purge school', await db.rpc('purge_school', { p_school: existing.id }));
    console.log('· removed the previous demo tenant');
  }
}

/* -------------------------------------------------------------------------- */
/* Seed                                                                        */
/* -------------------------------------------------------------------------- */

async function main() {
  console.log(`Seeding demo tenant into ${URL_}\n`);
  await teardown();

  /* --- tenant ------------------------------------------------------------ */
  // Insert fires seed_school_defaults() and seed_tenant_settings(), so roles,
  // fee types, merge fields, settings and a trial subscription arrive with it.
  const school = check(
    'create school',
    await db
      .from('schools')
      .insert({
        name: 'Greenwood International School',
        code: SCHOOL_CODE,
        board: 'CBSE',
        address: '14 Residency Road, Bengaluru 560025',
        phone: '+91 80 4123 7788',
        email: 'office@greenwood.demo',
        academic_year: '2026-2027',
        subdomain: 'greenwood',
      })
      .select('id')
      .single(),
  );
  console.log('✓ school');

  check(
    'tenant settings',
    await db
      .from('school_settings')
      .update({
        timezone: 'Asia/Kolkata',
        locale: 'en-IN',
        currency: 'INR',
        currency_symbol: '₹',
        // The shell's own defaults (lilac), so the demo shows the product's theme.
        theme: { primary: '#a47dab', accent: '#2971c6', radius: '0.5rem', mode: 'system' },
        branding: { tagline: 'Learning for life' },
      })
      .eq('school_id', school.id),
  );

  // Put the tenant on a real plan so the subscription screen has something to show.
  const growth = check(
    'find plan',
    await db.from('subscription_plans').select('id, price_yearly').eq('code', 'growth').single(),
  );
  const renews = new Date();
  renews.setFullYear(renews.getFullYear() + 1);
  check(
    'subscription',
    await db
      .from('school_subscriptions')
      .update({
        plan_id: growth.id,
        status: 'active',
        billing_cycle: 'yearly',
        amount: growth.price_yearly,
        renews_on: iso(renews),
      })
      .eq('school_id', school.id),
  );
  console.log('✓ settings + subscription');

  /* --- roles ------------------------------------------------------------- */
  const roles = check('read roles', await db.from('roles').select('id, name').eq('school_id', school.id));
  const roleId = (name) => roles.find((r) => r.name === name)?.id ?? null;

  // Give the non-admin roles a sensible matrix so signing in as a teacher
  // demonstrates a genuinely narrower app.
  //
  // These used to ship with NO grants, and this block was a plain `.insert()`.
  // `seed_school_starting_roles` now puts a starting matrix on every new school
  // from the trigger on `schools`, so by the time this runs the rows are already
  // there and the insert died on
  //
  //     duplicate key value violates unique constraint
  //     "role_permissions_role_id_page_key_key"
  //
  // — which killed the whole seeder on its third step and left a half-built
  // tenant behind.
  //
  // An upsert on that key was the first fix and it was not enough: upserting
  // MERGES, so each role kept every page the trigger had given it and gained
  // only the ones named here. The Teacher ended up holding nine page keys —
  // academics, exams, subjects, timetable and student_leave on top of these
  // four — which is the opposite of "genuinely narrower", and it broke G6:
  //
  //     ✗ teacher sees 114, expected 18 from their assigned sections
  //
  // not because scope narrowing is broken but because `students` carries a
  // SECOND select policy, `students_select_exams`, which lets whoever may view
  // `academics.exams` read the students of the classes they examine. Policies
  // OR together, so an unintended `exams` grant quietly widened the student
  // list past `students.list`'s scope — and the guard, reasonably, reads that
  // as the headline defect it exists to catch.
  //
  // So the matrix below is AUTHORITATIVE: the role's grants are cleared first
  // and then inserted, leaving exactly what is written here.
  const GRANTS = {
    Teacher: [
      ['dashboard', 'view'],
      ['students', 'view', 'print'],
      ['attendance', 'view', 'edit'],
      ['communication', 'view'],
    ],
    'Front Desk': [
      ['dashboard', 'view'],
      ['admissions', 'view', 'edit', 'print'],
      ['admission_fees', 'view', 'edit'],
      ['students', 'view'],
    ],
    Accountant: [
      ['dashboard', 'view'],
      ['fees', 'view', 'edit', 'export', 'print'],
      ['admission_fees', 'view', 'edit', 'export'],
      ['students', 'view'],
      ['subscription', 'view'],
    ],
  };

  const grantRows = [];
  for (const [name, pages] of Object.entries(GRANTS)) {
    const id = roleId(name);
    if (!id) continue;
    for (const [page, ...actions] of pages) {
      grantRows.push({
        school_id: school.id,
        role_id: id,
        page_key: page,
        can_view: true,
        can_edit: actions.includes('edit'),
        can_approve: actions.includes('approve'),
        can_export: actions.includes('export'),
        can_print: actions.includes('print'),
      });
    }
  }
  // Clear what the trigger chose for these three roles, then write the matrix.
  // Scoped to the roles named in GRANTS — the Administrator's own grants are
  // the trigger's and must stay.
  const seededRoleIds = Object.keys(GRANTS).map(roleId).filter(Boolean);
  if (seededRoleIds.length > 0) {
    check(
      'clear seeded role grants',
      await db.from('role_permissions').delete().in('role_id', seededRoleIds),
    );
  }
  check('role grants', await db.from('role_permissions').insert(grantRows));
  console.log(`✓ roles (${roles.length}) + ${grantRows.length} grants`);

  /* --- logins ------------------------------------------------------------ */
  const users = {};
  for (const login of LOGINS) {
    const created = check(
      `create user ${login.email}`,
      await db.auth.admin.createUser({
        email: login.email,
        password: PASSWORD,
        // Skips the confirmation mail, which no demo mailbox would receive.
        email_confirm: true,
        user_metadata: { full_name: login.name },
      }),
    );

    // handle_new_user() already made the profile; bind it to this tenant.
    check(
      `bind profile ${login.email}`,
      await db
        .from('profiles')
        .update({
          school_id: school.id,
          role: login.role,
          role_id: roleId(login.roleName),
          full_name: login.name,
          phone: '+91 98450 00000',
        })
        .eq('id', created.user.id),
    );

    users[login.email] = created.user.id;
  }
  console.log(`✓ ${LOGINS.length} logins`);

  /* --- academic structure ------------------------------------------------ */
  const session = check(
    'academic session',
    await db
      .from('academic_sessions')
      .insert({
        school_id: school.id,
        name: '2026-2027',
        start_date: '2026-04-01',
        end_date: '2027-03-31',
        is_active: true,
        admission_enabled: true,
      })
      .select('id')
      .single(),
  );

  const CLASSES = [
    ['Nursery', 'Pre-Primary', ['A', 'B']],
    ['LKG', 'Pre-Primary', ['A', 'B']],
    ['UKG', 'Pre-Primary', ['A']],
    ['Grade 1', 'Primary', ['A', 'B', 'C']],
    ['Grade 2', 'Primary', ['A', 'B']],
    ['Grade 3', 'Primary', ['A', 'B']],
    ['Grade 4', 'Primary', ['A']],
    ['Grade 5', 'Primary', ['A', 'B']],
    ['Grade 6', 'Middle', ['A', 'B']],
    ['Grade 7', 'Middle', ['A']],
    ['Grade 8', 'Middle', ['A', 'B']],
    ['Grade 9', 'Secondary', ['A', 'B']],
    ['Grade 10', 'Secondary', ['A']],
  ];

  const classRows = check(
    'classes',
    await db
      .from('classes')
      .insert(
        CLASSES.map(([name, type], index) => ({
          school_id: school.id,
          academic_session_id: session.id,
          name,
          class_type: type,
          total_capacity: 40,
          admission_open: index < 6,
          sort_order: index + 1,
        })),
      )
      .select('id, name'),
  );

  const sectionRows = [];
  for (const [name, , sections] of CLASSES) {
    const cls = classRows.find((c) => c.name === name);
    sections.forEach((s, i) =>
      sectionRows.push({
        school_id: school.id,
        class_id: cls.id,
        name: s,
        capacity: 40,
        sort_order: i + 1,
      }),
    );
  }
  check('sections', await db.from('sections').insert(sectionRows));
  console.log(`✓ session + ${classRows.length} classes + ${sectionRows.length} sections`);

  /* --- organisation ------------------------------------------------------ */
  const departments = check(
    'departments',
    await db
      .from('departments')
      .insert(
        ['Academics', 'Administration', 'Accounts', 'Sports', 'Transport'].map((name) => ({
          school_id: school.id,
          name,
        })),
      )
      .select('id, name'),
  );
  const deptId = (name) => departments.find((d) => d.name === name).id;

  const designations = check(
    'designations',
    await db
      .from('designations')
      .insert([
        { school_id: school.id, department_id: deptId('Academics'), name: 'Principal' },
        { school_id: school.id, department_id: deptId('Academics'), name: 'Senior Teacher' },
        { school_id: school.id, department_id: deptId('Academics'), name: 'Teacher' },
        { school_id: school.id, department_id: deptId('Administration'), name: 'Office Manager' },
        { school_id: school.id, department_id: deptId('Administration'), name: 'Receptionist' },
        { school_id: school.id, department_id: deptId('Accounts'), name: 'Accountant' },
        { school_id: school.id, department_id: deptId('Sports'), name: 'Sports Coach' },
      ])
      .select('id, name'),
  );
  const desigId = (name) => designations.find((d) => d.name === name).id;
  console.log(`✓ ${departments.length} departments + ${designations.length} designations`);

  /* --- staff ------------------------------------------------------------- */
  const STAFF = [
    ['Asha', 'Menon', 'F', 'Academics', 'Principal', 'admin@demo.school'],
    ['Ravi', 'Kulkarni', 'M', 'Academics', 'Senior Teacher', 'teacher@demo.school'],
    ['Neha', 'Iyer', 'F', 'Administration', 'Receptionist', 'frontdesk@demo.school'],
    ['Vikram', 'Rao', 'M', 'Accounts', 'Accountant', 'accounts@demo.school'],
    ['Priya', 'Nair', 'F', 'Academics', 'Teacher', null],
    ['Arjun', 'Desai', 'M', 'Academics', 'Teacher', null],
    ['Fatima', 'Sheikh', 'F', 'Academics', 'Teacher', null],
    ['Suresh', 'Patil', 'M', 'Sports', 'Sports Coach', null],
    ['Anita', 'Joshi', 'F', 'Administration', 'Office Manager', null],
  ];

  check(
    'staff',
    await db.from('staff').insert(
      STAFF.map(([first, last, gender, dept, desig, email], i) => ({
        school_id: school.id,
        employee_no: `EMP${String(i + 1).padStart(4, '0')}`,
        first_name: first,
        last_name: last,
        gender,
        dob: `19${80 + (i % 15)}-0${(i % 9) + 1}-1${i % 9}`,
        email: email ?? `${first.toLowerCase()}.${last.toLowerCase()}@greenwood.demo`,
        phone: `+91 98${String(45000000 + i * 1111).slice(0, 8)}`,
        department_id: deptId(dept),
        designation_id: desigId(desig),
        department: dept,
        designation: desig,
        date_of_joining: `202${i % 5}-06-01`,
        status: 'active',
        login_enabled: Boolean(email),
        // The link, not just the flag. `login_enabled` is a label on the
        // directory; `profile_id` is what `iam.current_staff_id()` reads to
        // turn a signed-in user back into their own employee row — without it
        // the four seeded logins can see the staff list but are not on it.
        profile_id: email ? users[email] : null,
      })),
    ),
  );
  console.log(`✓ ${STAFF.length} staff`);

  /* --- students ---------------------------------------------------------- */
  const FIRST = ['Aarav', 'Diya', 'Vihaan', 'Ananya', 'Advait', 'Ishita', 'Kabir', 'Meera',
    'Rohan', 'Saanvi', 'Aditya', 'Riya', 'Arnav', 'Tara', 'Dhruv', 'Kiara',
    'Ayaan', 'Navya', 'Reyansh', 'Anvi', 'Shaurya', 'Myra', 'Atharv', 'Aadhya'];
  const LAST = ['Sharma', 'Reddy', 'Nair', 'Patel', 'Gupta', 'Menon', 'Rao', 'Iyer',
    'Singh', 'Desai', 'Kulkarni', 'Bose'];
  const BLOOD = ['A+', 'B+', 'O+', 'AB+', 'A-', 'O-'];

  const studentRows = [];
  let admissionSeq = 1;
  for (const [name, , sections] of CLASSES) {
    for (const section of sections) {
      // 6 students per section keeps the dataset realistic but quick to seed.
      for (let i = 0; i < 6; i++) {
        // First name cycles every 24, surname advances once per full cycle, so
        // the pair stays unique for 24 × 12 students instead of repeating every
        // few rows — the search screens are useless with 40 identical names.
        const first = FIRST[admissionSeq % FIRST.length];
        const last = LAST[Math.floor(admissionSeq / FIRST.length) % LAST.length];
        const father = `${last} Kumar`;
        studentRows.push({
          school_id: school.id,
          academic_session_id: session.id,
          admission_no: `ADM${String(admissionSeq).padStart(5, '0')}`,
          first_name: first,
          last_name: last,
          gender: admissionSeq % 2 === 0 ? 'F' : 'M',
          dob: `20${String(10 + (admissionSeq % 12)).padStart(2, '0')}-0${(admissionSeq % 9) + 1}-1${admissionSeq % 9}`,
          phone: `+91 90${String(12000000 + admissionSeq * 137).slice(0, 8)}`,
          guardian_name: father,
          guardian_phone: `+91 90${String(12000000 + admissionSeq * 137).slice(0, 8)}`,
          father_name: father,
          mother_name: `${FIRST[(admissionSeq + 4) % FIRST.length]} Devi`,
          class_name: name,
          section,
          blood_group: BLOOD[admissionSeq % BLOOD.length],
          date_of_admission: '2026-04-05',
          status: 'active',
        });
        admissionSeq++;
      }
    }
  }

  const students = check(
    'students',
    await db.from('students').insert(studentRows).select('id, class_name, section'),
  );
  console.log(`✓ ${students.length} students`);

  /* --- admission enquiries ---------------------------------------------- */
  /*
   * Say where a record may start, before creating any.
   *
   * 0082 added `trg_enquiry_entry_stage`, a BEFORE INSERT guard that refuses a
   * record created at a stage the school does not start records at. The list
   * comes from `admission_settings.entry_stages`, and a school with no settings
   * row falls back to `['enquiry']` alone — which every school here has, because
   * the per-school seed blocks ran before these tenants existed. So this seeder
   * died on
   *
   *     A new admission record cannot be created at the application stage.
   *
   * and left a half-built tenant behind. The fixture's whole purpose is a
   * pipeline with records sitting in each of the four stages, so the honest fix
   * is to say so in the setting the guard actually reads, rather than to insert
   * everything at `enquiry` and then march each row forward past
   * `trg_enquiry_guard` one legal transition at a time.
   */
  check(
    'admission entry stages',
    await db
      .from('admission_settings')
      .upsert(
        { school_id: school.id, entry_stages: ['enquiry', 'application', 'evaluation', 'confirmation'] },
        { onConflict: 'school_id' },
      ),
  );

  const STAGES = ['enquiry', 'application', 'evaluation', 'confirmation'];
  const SOURCES = ['walk-in', 'website', 'referral', 'phone'];
  const enquiryRows = [];
  for (let i = 0; i < 16; i++) {
    const stage = STAGES[i % STAGES.length];
    enquiryRows.push({
      school_id: school.id,
      academic_session_id: session.id,
      enquiry_no: `ENQ${String(i + 1).padStart(5, '0')}`,
      application_no: i % STAGES.length >= 1 ? `APP${String(i + 1).padStart(5, '0')}` : null,
      student_name: `${FIRST[(i * 5) % FIRST.length]} ${LAST[(i * 2) % LAST.length]}`,
      parent_name: `${LAST[i % LAST.length]} Prasad`,
      phone: `+91 99${String(30000000 + i * 4321).slice(0, 8)}`,
      email: `parent${i + 1}@example.com`,
      class_applied: CLASSES[i % 6][0],
      status: stage,
      source: SOURCES[i % SOURCES.length],
      follow_up_date: iso(new Date(Date.now() + (i % 7) * 86400000)),
      notes: 'Interested in the CBSE stream; asked about transport.',
    });
  }
  check('enquiries', await db.from('admission_enquiries').insert(enquiryRows));
  console.log(`✓ ${enquiryRows.length} admission enquiries`);

  /* --- attendance -------------------------------------------------------- */
  // Fourteen days back, weekdays only, so the register and the monthly
  // percentages have something to compute against.
  const attendanceRows = [];
  for (let back = 1; back <= 14; back++) {
    const day = new Date();
    day.setDate(day.getDate() - back);
    if (day.getDay() === 0) continue; // Sunday

    for (const [index, student] of students.entries()) {
      // Deterministic ~92% present, with a scatter of late and absent.
      const roll = (index * 31 + back * 17) % 100;
      const status = roll < 88 ? 'present' : roll < 94 ? 'late' : roll < 98 ? 'absent' : 'leave';
      attendanceRows.push({
        school_id: school.id,
        academic_session_id: session.id,
        student_id: student.id,
        class_name: student.class_name,
        section: student.section,
        date: iso(day),
        status,
        marked_by: users['teacher@demo.school'],
      });
    }
  }

  // Chunked: a few thousand rows in one insert trips the request size limit.
  for (let i = 0; i < attendanceRows.length; i += 500) {
    check('attendance', await db.from('attendance').insert(attendanceRows.slice(i, i + 500)));
  }
  console.log(`✓ ${attendanceRows.length} attendance records`);

  /* --- Phase 1: academic structure --------------------------------------- */
  const houses = check(
    'houses',
    await db
      .from('houses')
      .insert([
        { school_id: school.id, name: 'Ruby', code: 'RUB', color: '#e11d48', motto: 'Courage above all', sort_order: 1 },
        { school_id: school.id, name: 'Emerald', code: 'EMR', color: '#059669', motto: 'Grow in wisdom', sort_order: 2 },
        { school_id: school.id, name: 'Sapphire', code: 'SAP', color: '#2563eb', motto: 'Depth and calm', sort_order: 3 },
        { school_id: school.id, name: 'Topaz', code: 'TOP', color: '#d97706', motto: 'Shine together', sort_order: 4 },
      ])
      .select('id'),
  );

  const streams = check(
    'streams',
    await db
      .from('streams')
      .insert([
        { school_id: school.id, name: 'Science', code: 'SCI', sort_order: 1 },
        { school_id: school.id, name: 'Commerce', code: 'COM', sort_order: 2 },
        { school_id: school.id, name: 'Arts', code: 'ART', sort_order: 3 },
      ])
      .select('id, name'),
  );

  check(
    'terms',
    await db.from('terms').insert([
      { school_id: school.id, academic_session_id: session.id, name: 'Term 1', start_date: '2026-04-01', end_date: '2026-09-30', sort_order: 1 },
      { school_id: school.id, academic_session_id: session.id, name: 'Term 2', start_date: '2026-10-01', end_date: '2027-03-31', sort_order: 2 },
    ]),
  );

  check(
    'curricula',
    await db.from('curricula').insert([
      { school_id: school.id, name: 'CBSE 2026 Syllabus', board: 'CBSE', description: 'NCERT-aligned across all grades.' },
    ]),
  );

  // Spread students across houses so the grouping is visible in lists.
  for (const [index, house] of houses.entries()) {
    const slice = students.filter((_, i) => i % houses.length === index).map((s) => s.id);
    if (slice.length) {
      check('assign house', await db.from('students').update({ house_id: house.id }).in('id', slice));
    }
  }
  console.log(`✓ ${houses.length} houses + ${streams.length} streams + 2 terms`);

  /* --- Phase 1: subjects -------------------------------------------------- */
  const SUBJECTS = [
    ['English', 'ENG', 'language'],
    ['Hindi', 'HIN', 'language'],
    ['Mathematics', 'MATH', 'core'],
    ['Science', 'SCI', 'core'],
    ['Social Studies', 'SST', 'core'],
    ['Computer Science', 'CS', 'elective'],
    ['Physical Education', 'PE', 'co_scholastic'],
    ['Art & Craft', 'ART', 'co_scholastic'],
  ];

  const subjectRows = check(
    'subjects',
    await db
      .from('subjects')
      .insert(
        SUBJECTS.map(([name, code, type], i) => ({
          school_id: school.id,
          name,
          code,
          subject_type: type,
          // Co-scholastic subjects are graded but kept out of percentage totals.
          is_graded: type !== 'co_scholastic',
          sort_order: i + 1,
        })),
      )
      .select('id, name, subject_type'),
  );

  const teachingStaff = check(
    'read staff',
    await db.from('staff').select('id, first_name').eq('school_id', school.id).order('employee_no'),
  );

  /*
   * Every section gets a class teacher.
   *
   * This was missing entirely, and `sections.class_teacher_id` was null on all
   * 23 — which is not how any school runs, and it took G11 down with it:
   * `scripts/ci/parent-portal.mjs` picks its test child from a section that HAS
   * a class teacher (check 4 is about what a parent may message), so it refused
   * to run at all with "fewer than 3 students in a section with a class teacher
   * — G11 cannot run". A guard that cannot find a fixture reports a fixture
   * problem, not a code problem, so the whole parent portal went unverified.
   *
   * Rotated across the teaching staff rather than one-per-section: 9 staff for
   * 23 sections, and there is no unique index on `class_teacher_id` because a
   * real teacher does hold more than one. Assigning it also fires
   * `trg_sync_section_chat_group`, so the section chat groups come into being
   * the same way they do in the application.
   */
  const allSections = check(
    'read sections for class teachers',
    await db.from('sections').select('id').eq('school_id', school.id).order('sort_order'),
  );
  for (const [index, section] of allSections.entries()) {
    check(
      'class teacher',
      await db
        .from('sections')
        .update({ class_teacher_id: teachingStaff[index % teachingStaff.length].id })
        .eq('id', section.id),
    );
  }
  console.log(`✓ class teachers on ${allSections.length} sections`);

  // Map the five core/language subjects onto every class, rotating teachers.
  const mappable = subjectRows.filter((s) => s.subject_type !== 'co_scholastic');
  const classSubjectRows = [];
  for (const [ci, cls] of classRows.entries()) {
    for (const [si, subject] of mappable.entries()) {
      classSubjectRows.push({
        school_id: school.id,
        academic_session_id: session.id,
        class_id: cls.id,
        subject_id: subject.id,
        staff_id: teachingStaff[(ci + si) % teachingStaff.length].id,
        max_marks: 100,
        pass_marks: 35,
        weekly_periods: subject.subject_type === 'core' ? 5 : 4,
        sort_order: si + 1,
      });
    }
  }
  check('class subjects', await db.from('class_subjects').insert(classSubjectRows));
  console.log(`✓ ${subjectRows.length} subjects + ${classSubjectRows.length} class mappings`);

  /* --- Phase 1: periods, holidays, timetable ------------------------------ */
  const PERIODS = [
    ['Period 1', '09:00', '09:45', false],
    ['Period 2', '09:45', '10:30', false],
    ['Short Break', '10:30', '10:45', true],
    ['Period 3', '10:45', '11:30', false],
    ['Period 4', '11:30', '12:15', false],
    ['Lunch', '12:15', '13:00', true],
    ['Period 5', '13:00', '13:45', false],
    ['Period 6', '13:45', '14:30', false],
  ];

  const periodRows = check(
    'periods',
    await db
      .from('periods')
      .insert(
        PERIODS.map(([name, start, end, isBreak], i) => ({
          school_id: school.id,
          name,
          start_time: start,
          end_time: end,
          is_break: isBreak,
          sort_order: i + 1,
        })),
      )
      .select('id, name, is_break, sort_order'),
  );

  check(
    'holidays',
    await db.from('holidays').insert([
      { school_id: school.id, academic_session_id: session.id, name: 'Independence Day', start_date: '2026-08-15', end_date: '2026-08-15', holiday_type: 'holiday' },
      { school_id: school.id, academic_session_id: session.id, name: 'Dussehra Break', start_date: '2026-10-19', end_date: '2026-10-23', holiday_type: 'vacation' },
      { school_id: school.id, academic_session_id: session.id, name: 'Diwali', start_date: '2026-11-08', end_date: '2026-11-11', holiday_type: 'vacation' },
      { school_id: school.id, academic_session_id: session.id, name: 'Winter Break', start_date: '2026-12-24', end_date: '2027-01-01', holiday_type: 'vacation' },
      { school_id: school.id, academic_session_id: session.id, name: 'Annual Day', start_date: '2027-02-12', end_date: '2027-02-12', holiday_type: 'event' },
    ]),
  );

  // Build a real week for the first three sections. A teacher may hold only one
  // slot per (weekday, period) school-wide, so track what is taken as we go —
  // otherwise the unique index rejects the insert.
  const sectionsForGrid = check(
    'read sections',
    await db.from('sections').select('id, class_id, name').eq('school_id', school.id).limit(3),
  );

  const teachingPeriods = periodRows.filter((p) => !p.is_break).sort((a, b) => a.sort_order - b.sort_order);
  const takenByStaff = new Set();
  const timetableRows = [];

  for (const [si, section] of sectionsForGrid.entries()) {
    for (let weekday = 1; weekday <= 5; weekday++) {
      for (const [pi, period] of teachingPeriods.entries()) {
        const subject = mappable[(weekday + pi) % mappable.length];

        // Find a teacher who is free in this exact slot.
        let staffId = null;
        for (let attempt = 0; attempt < teachingStaff.length; attempt++) {
          const candidate = teachingStaff[(si * 3 + weekday + pi + attempt) % teachingStaff.length];
          const key = `${candidate.id}:${weekday}:${period.id}`;
          if (!takenByStaff.has(key)) {
            takenByStaff.add(key);
            staffId = candidate.id;
            break;
          }
        }

        timetableRows.push({
          school_id: school.id,
          academic_session_id: session.id,
          class_id: section.class_id,
          section_id: section.id,
          weekday,
          period_id: period.id,
          subject_id: subject.id,
          staff_id: staffId,
          room: `R${100 + si}`,
        });
      }
    }
  }
  check('timetable', await db.from('timetable_entries').insert(timetableRows));
  console.log(
    `✓ ${periodRows.length} periods + 5 holidays + ${timetableRows.length} timetable slots`,
  );

  /* --- Phase 1: roll numbers ---------------------------------------------- */
  // Alphabetical within each class-section, matching the RPC's default.
  const bySection = new Map();
  for (const student of students) {
    const key = `${student.class_name}|${student.section}`;
    if (!bySection.has(key)) bySection.set(key, []);
    bySection.get(key).push(student);
  }
  let rollCount = 0;
  for (const group of bySection.values()) {
    const sorted = [...group].sort((a, b) => a.id.localeCompare(b.id));
    for (const [index, student] of sorted.entries()) {
      check('roll no', await db.from('students').update({ roll_no: index + 1 }).eq('id', student.id));
      rollCount++;
    }
  }
  console.log(`✓ ${rollCount} roll numbers`);

  /* --- library: masters (L1) ---------------------------------------------- */
  const teacherProfileId = users['teacher@demo.school'];
  const adminProfileId = users['admin@demo.school'];

  const libraries = check(
    'libraries',
    await db
      .from('libraries')
      .insert([
        { school_id: school.id, library_name: 'Main Library', library_code: 'MAIN', branch: 'Senior Block' },
        { school_id: school.id, library_name: 'Junior Library', library_code: 'JUNIOR', branch: 'Primary Block' },
      ])
      .select('id, library_name'),
  );
  const libraryId = (name) => libraries.find((l) => l.library_name === name).id;

  const membershipTypes = check(
    'membership types',
    await db
      .from('library_membership_types')
      .insert([
        { school_id: school.id, name: 'Student', max_books: 2, loan_period_days: 14, max_renewals: 1 },
        {
          school_id: school.id,
          name: 'Staff',
          max_books: 5,
          loan_period_days: 30,
          max_renewals: 2,
        },
      ])
      .select('id, name'),
  );
  const membershipTypeId = (name) => membershipTypes.find((m) => m.name === name).id;

  const libCategories = check(
    'library categories',
    await db
      .from('library_categories')
      .insert(
        ['Fiction', 'Non-Fiction', 'Reference', 'Science', 'Biography'].map((name) => ({
          school_id: school.id,
          name,
        })),
      )
      .select('id, name'),
  );
  const categoryId = (name) => libCategories.find((c) => c.name === name).id;

  const bookTypes = check(
    'book types',
    await db
      .from('library_book_types')
      .insert(
        ['Textbook', 'Story', 'Reference', 'Magazine'].map((name) => ({ school_id: school.id, name })),
      )
      .select('id, name'),
  );
  const bookTypeId = (name) => bookTypes.find((t) => t.name === name).id;

  const libAuthors = check(
    'library authors',
    await db
      .from('library_authors')
      .insert(
        [
          'A.P.J. Abdul Kalam',
          'Jawaharlal Nehru',
          'Vishnu Sharma',
          'R.K. Narayan',
          'Rudyard Kipling',
          'Stephen Hawking',
          'J.K. Rowling',
          'Pran Kumar Sharma',
        ].map((name) => ({ school_id: school.id, name })),
      )
      .select('id, name'),
  );
  const authorId = (name) => libAuthors.find((a) => a.name === name).id;

  const libPublishers = check(
    'library publishers',
    await db
      .from('library_publishers')
      .insert(
        ['Penguin India', 'NCERT', 'Bloomsbury', 'HarperCollins India'].map((name) => ({
          school_id: school.id,
          name,
        })),
      )
      .select('id, name'),
  );
  const publisherId = (name) => libPublishers.find((p) => p.name === name).id;

  const libLanguages = check(
    'library languages',
    await db
      .from('library_languages')
      .insert(['English', 'Hindi'].map((name) => ({ school_id: school.id, name })))
      .select('id, name'),
  );
  const languageId = (name) => libLanguages.find((l) => l.name === name).id;

  const libFloors = check(
    'library floors',
    await db
      .from('library_locations')
      .insert([
        { school_id: school.id, library_id: libraryId('Main Library'), location_type: 'floor', name: 'Ground Floor', code: 'MAIN-GF' },
        { school_id: school.id, library_id: libraryId('Junior Library'), location_type: 'floor', name: 'Ground Floor', code: 'JUNIOR-GF' },
      ])
      .select('id, library_id'),
  );
  const libLocations = check(
    'library racks',
    await db
      .from('library_locations')
      .insert([
        {
          school_id: school.id,
          library_id: libraryId('Main Library'),
          parent_id: libFloors.find((f) => f.library_id === libraryId('Main Library')).id,
          location_type: 'rack',
          name: 'Fiction Rack',
          code: 'MAIN-GF-R1',
        },
        {
          school_id: school.id,
          library_id: libraryId('Main Library'),
          parent_id: libFloors.find((f) => f.library_id === libraryId('Main Library')).id,
          location_type: 'rack',
          name: 'Reference Rack',
          code: 'MAIN-GF-R2',
        },
        {
          school_id: school.id,
          library_id: libraryId('Junior Library'),
          parent_id: libFloors.find((f) => f.library_id === libraryId('Junior Library')).id,
          location_type: 'rack',
          name: 'Story Rack',
          code: 'JUNIOR-GF-R1',
        },
      ])
      .select('id, library_id, name'),
  );

  check(
    'fine settings',
    await db.from('library_fine_settings').insert({
      school_id: school.id,
      fine_type: 'per_day',
      grace_period_days: 3,
      fine_per_day: 2,
      maximum_fine: 100,
    }),
  );
  check(
    'issue rules',
    await db.from('library_issue_rules').insert({
      school_id: school.id,
      default_max_books: 2,
      default_loan_period_days: 14,
      pending_fine_restriction: true,
    }),
  );
  console.log(
    `✓ ${libraries.length} libraries + ${membershipTypes.length} membership types + ${libCategories.length} categories + ${bookTypes.length} book types + ${libAuthors.length} authors + ${libPublishers.length} publishers + ${libLanguages.length} languages + ${libFloors.length + libLocations.length} locations + fine settings + issue rules`,
  );

  /* --- library: catalogue (L2) --------------------------------------------- */
  const BOOKS = [
    ['Wings of Fire', 'A.P.J. Abdul Kalam', 'Biography', 'Reference', 'English', 'Penguin India', 1999],
    ['The Discovery of India', 'Jawaharlal Nehru', 'Non-Fiction', 'Reference', 'English', 'Penguin India', 1946],
    ['Panchatantra Tales', 'Vishnu Sharma', 'Fiction', 'Story', 'English', 'HarperCollins India', 2005],
    ['NCERT Mathematics — Class 8', 'Vishnu Sharma', 'Science', 'Textbook', 'English', 'NCERT', 2023],
    ['NCERT Science — Class 8', 'Stephen Hawking', 'Science', 'Textbook', 'English', 'NCERT', 2023],
    ['Malgudi Days', 'R.K. Narayan', 'Fiction', 'Story', 'English', 'Penguin India', 1943],
    ['The Jungle Book', 'Rudyard Kipling', 'Fiction', 'Story', 'English', 'HarperCollins India', 1894],
    ['A Brief History of Time', 'Stephen Hawking', 'Science', 'Reference', 'English', 'Bloomsbury', 1988],
    ['Harry Potter and the Philosopher’s Stone', 'J.K. Rowling', 'Fiction', 'Story', 'English', 'Bloomsbury', 1997],
    ['Chacha Chaudhary', 'Pran Kumar Sharma', 'Fiction', 'Magazine', 'Hindi', 'HarperCollins India', 1971],
    ['Encyclopedia of General Knowledge', 'Jawaharlal Nehru', 'Reference', 'Reference', 'English', 'NCERT', 2022],
    ['Panchtantra Ki Kahaniyan', 'Vishnu Sharma', 'Fiction', 'Story', 'Hindi', 'HarperCollins India', 2010],
  ];

  const libBooks = check(
    'library books',
    await db
      .from('library_books')
      .insert(
        BOOKS.map(([title, , category, bookType, language, publisher, year]) => ({
          school_id: school.id,
          title,
          category_id: categoryId(category),
          book_type_id: bookTypeId(bookType),
          primary_language_id: languageId(language),
          publisher_id: publisherId(publisher),
          publication_year: year,
        })),
      )
      .select('id, title'),
  );
  const bookIdByTitle = (title) => libBooks.find((b) => b.title === title).id;

  check(
    'book authors',
    await db.from('library_book_authors').insert(
      BOOKS.map(([title, author]) => ({
        school_id: school.id,
        book_id: bookIdByTitle(title),
        author_id: authorId(author),
      })),
    ),
  );

  // A light subject mapping onto the school's own subject list (0015) — not a
  // duplicate list, matching the module's own decision.
  const subjectId = (name) => subjectRows.find((s) => s.name === name)?.id ?? null;
  const bookSubjectRows = [
    ['NCERT Mathematics — Class 8', 'Mathematics'],
    ['NCERT Science — Class 8', 'Science'],
    ['A Brief History of Time', 'Science'],
    ['The Discovery of India', 'Social Studies'],
    ['Encyclopedia of General Knowledge', 'Social Studies'],
  ]
    .map(([title, subject]) => ({ school_id: school.id, book_id: bookIdByTitle(title), subject_id: subjectId(subject) }))
    .filter((row) => row.subject_id);
  check('book subjects', await db.from('library_book_subjects').insert(bookSubjectRows));

  // Two or three copies per title, split across the two libraries and racks.
  const copyRows = [];
  for (const [i, [title]] of BOOKS.entries()) {
    const copies = i % 3 === 0 ? 3 : 2;
    for (let c = 0; c < copies; c++) {
      const inJunior = i % 4 === 3; // a handful of titles also live in the Junior library
      const library = inJunior && c === copies - 1 ? 'Junior Library' : 'Main Library';
      const rack = library === 'Junior Library' ? 'Story Rack' : c % 2 === 0 ? 'Fiction Rack' : 'Reference Rack';
      copyRows.push({
        school_id: school.id,
        book_id: bookIdByTitle(title),
        library_id: libraryId(library),
        location_id: libLocations.find((l) => l.library_id === libraryId(library) && l.name === rack)?.id ?? null,
        condition: 'good',
        acquisition_date: '2026-04-10',
        purchase_price: 250 + (i % 5) * 40,
      });
    }
  }
  const bookCopies = check('book copies', await db.from('library_book_copies').insert(copyRows).select('id, book_id, status'));
  console.log(`✓ ${libBooks.length} books + ${bookSubjectRows.length} subject mappings + ${bookCopies.length} copies`);

  /* --- library: members (L3) ----------------------------------------------- */
  // A dozen students and two staff become library members.
  const memberStudents = students.slice(0, 12);
  const memberStaff = teachingStaff.slice(0, 2);

  const libMembers = check(
    'library members',
    await db
      .from('library_members')
      .insert([
        ...memberStudents.map((s) => ({
          school_id: school.id,
          member_type: 'student',
          member_id: s.id,
          membership_type_id: membershipTypeId('Student'),
        })),
        ...memberStaff.map((s) => ({
          school_id: school.id,
          member_type: 'staff',
          member_id: s.id,
          membership_type_id: membershipTypeId('Staff'),
        })),
      ])
      .select('id, member_type, member_id'),
  );
  console.log(`✓ ${libMembers.length} library members`);

  /* --- library: circulation (L4) — through the real RPCs, never a raw insert */
  const availableCopies = bookCopies.filter((c) => c.status === 'available');
  const loanIds = [];
  for (let i = 0; i < 6 && i < availableCopies.length; i++) {
    const loanId = check(
      `issue loan ${i}`,
      await db.rpc('library_issue_book', {
        p_school_id: school.id,
        p_copy_id: availableCopies[i].id,
        p_member_id: libMembers[i % libMembers.length].id,
        p_performed_by: teacherProfileId,
      }),
    );
    loanIds.push(loanId);
  }

  // Backdate two loans so they are genuinely overdue — the RPC itself never
  // lets a client set due_date, so this is a direct update, same technique
  // every migration's own verification probe uses.
  check(
    'backdate loan 0',
    await db.from('library_loans').update({ due_date: iso(new Date(Date.now() - 20 * 86400000)) }).eq('id', loanIds[0]),
  );
  check(
    'backdate loan 1',
    await db.from('library_loans').update({ due_date: iso(new Date(Date.now() - 6 * 86400000)) }).eq('id', loanIds[1]),
  );

  // Return the two overdue loans late — vw_library_loans.fine_outstanding
  // becomes real the moment they are back, with nothing extra to insert.
  check(
    'return loan 0',
    await db.rpc('library_return_book', {
      p_school_id: school.id,
      p_copy_id: availableCopies[0].id,
      p_condition: 'good',
      p_performed_by: teacherProfileId,
    }),
  );
  check(
    'return loan 1',
    await db.rpc('library_return_book', {
      p_school_id: school.id,
      p_copy_id: availableCopies[1].id,
      p_condition: 'fair',
      p_performed_by: teacherProfileId,
    }),
  );

  // Renew one of the still-open loans.
  check(
    'renew loan',
    await db.rpc('library_renew_loan', { p_school_id: school.id, p_loan_id: loanIds[2], p_performed_by: teacherProfileId }),
  );

  // Reserve a book for a member who does not already hold a copy of it — the
  // last member seeded (a staff member) never received one of the six loans above.
  const reservedBook = libBooks.find((b) => b.title === 'Harry Potter and the Philosopher’s Stone');
  check(
    'reservation',
    await db.rpc('library_create_reservation', {
      p_school_id: school.id,
      p_book_id: reservedBook.id,
      p_member_id: libMembers[libMembers.length - 1].id,
      p_performed_by: teacherProfileId,
    }),
  );
  console.log(`✓ ${loanIds.length} loans issued (2 overdue-and-returned, 1 renewed) + 1 reservation`);

  /* --- library: fines (L5) — collect one, waive another -------------------- */
  const { data: fineLoans } = await db
    .from('vw_library_loans')
    .select('id, fine_outstanding')
    .eq('school_id', school.id)
    .in('id', [loanIds[0], loanIds[1]]);

  const loan0Fine = fineLoans?.find((l) => l.id === loanIds[0]);
  const loan1Fine = fineLoans?.find((l) => l.id === loanIds[1]);

  if (loan0Fine?.fine_outstanding > 0) {
    check(
      'collect fine',
      await db.rpc('library_collect_fine', {
        p_school_id: school.id,
        p_loan_id: loanIds[0],
        p_amount: loan0Fine.fine_outstanding,
        p_performed_by: teacherProfileId,
      }),
    );
  }

  if (loan1Fine?.fine_outstanding > 0) {
    const waiver = check(
      'request waiver',
      await db
        .from('library_fine_waivers')
        .insert({
          school_id: school.id,
          loan_id: loanIds[1],
          member_id: libMembers[1 % libMembers.length].id,
          amount: loan1Fine.fine_outstanding,
          reason: 'Family hardship — waived by the principal.',
          requested_by: teacherProfileId,
        })
        .select('id')
        .single(),
    );
    check(
      'approve waiver',
      await db
        .from('library_fine_waivers')
        .update({ status: 'approved', decision_remark: 'Approved.', decided_by: adminProfileId })
        .eq('id', waiver.id),
    );
  }
  console.log('✓ one fine collected + one fine waived');

  /* --- library: acquisition (L8) — request -> order -> receiving ----------- */
  const librarySupplier = check(
    'library supplier',
    await db
      .from('inventory_suppliers')
      .insert({
        school_id: school.id,
        company_name: 'Scholastic Book Distributors',
        contact_person: 'Meera Kapoor',
        email_id: 'orders@scholastic.demo',
        phone_no: '+91 80 4567 1234',
      })
      .select('id')
      .single(),
  );

  const restockBook1 = libBooks.find((b) => b.title === 'Malgudi Days');
  const restockBook2 = libBooks.find((b) => b.title === 'The Jungle Book');

  const purchaseRequestId = check(
    'purchase request',
    await db.rpc('library_create_purchase_request', {
      p_school_id: school.id,
      p_library_id: libraryId('Main Library'),
      p_requested_by: teacherProfileId,
      p_notes: 'Popular titles running low — please restock for the new term.',
      p_items: [
        { book_id: restockBook1.id, quantity: 5 },
        { book_id: restockBook2.id, quantity: 3 },
      ],
    }),
  );
  check(
    'approve purchase request',
    await db
      .from('library_purchase_requests')
      .update({
        status: 'approved',
        decision_remark: 'Approved for this term’s budget.',
        decided_by: adminProfileId,
        decided_at: new Date().toISOString(),
      })
      .eq('id', purchaseRequestId),
  );

  const purchaseOrderId = check(
    'purchase order',
    await db.rpc('library_create_purchase_order', {
      p_school_id: school.id,
      p_library_id: libraryId('Main Library'),
      p_supplier_id: librarySupplier.id,
      p_request_id: purchaseRequestId,
      p_expected_delivery_date: iso(new Date(Date.now() + 10 * 86400000)),
      p_notes: 'Restocking order for the new term.',
      p_created_by: teacherProfileId,
      p_items: [
        { book_id: restockBook1.id, quantity: 5, unit_price: 220 },
        { book_id: restockBook2.id, quantity: 3, unit_price: 180 },
      ],
    }),
  );

  const { data: poItems } = await db
    .from('library_purchase_order_items')
    .select('id, book_id, ordered_quantity, unit_price')
    .eq('purchase_order_id', purchaseOrderId);

  check(
    'receive goods',
    await db.rpc('library_receive_grn', {
      p_school_id: school.id,
      p_po_id: purchaseOrderId,
      p_supplier_challan_number: 'CHALLAN-DEMO-01',
      p_notes: 'Partial delivery — remainder to follow.',
      p_performed_by: teacherProfileId,
      p_items: poItems.map((item) => ({
        purchase_order_item_id: item.id,
        received_quantity: item.ordered_quantity - 1,
        accepted_quantity: item.ordered_quantity - 2,
        rejected_quantity: 1,
        unit_price: item.unit_price,
      })),
    }),
  );
  console.log('✓ 1 supplier + purchase request (approved) + purchase order + partial receipt');

  /* --- notifications ----------------------------------------------------- */
  const adminId = users['admin@demo.school'];
  check(
    'notifications',
    await db.from('notifications').insert([
      {
        school_id: school.id,
        user_id: adminId,
        title: '4 admissions awaiting approval',
        body: 'Enquiries have reached the confirmation stage and need sign-off.',
        kind: 'warning',
        category: 'admission',
        link: '/admission',
      },
      {
        school_id: school.id,
        user_id: adminId,
        title: 'Attendance not marked for Grade 7 A',
        body: 'Yesterday’s register is still open.',
        kind: 'error',
        category: 'attendance',
        link: '/attendance',
      },
      {
        school_id: school.id,
        user_id: adminId,
        title: 'Welcome to Greenwood International',
        body: 'Your demo tenant is ready. Start with Settings → Localisation.',
        kind: 'success',
        category: 'system',
        link: '/settings',
        read_at: new Date().toISOString(),
      },
    ]),
  );
  console.log('✓ notifications\n');

  /*
   * Rebuild the summary tables this seeder wrote behind.
   *
   * The dashboards read rollups, not the source tables, and the rollups are
   * maintained by triggers on the application's own writes. A seeder inserts
   * 1,656 attendance rows and a fee ledger straight past those triggers, so the
   * rollup is left describing a tenant that no longer exists and G33 fails with
   *
   *     ✗ attendance_day_rollup — 12 group(s) disagree with the source table
   *
   * which reads as a broken rollup rather than as a seeder that did not finish
   * its job. 120 days covers everything written above with room to spare; the
   * window is a day count, and the function returns how many days it rebuilt.
   */
  for (const [fn, args] of [
    ['refresh_attendance_rollups', { p_days: 120 }],
    ['refresh_exam_rollups', {}],
    ['refresh_fee_rollups', { p_days: 400 }],
  ]) {
    check(fn, await db.rpc(fn, args));
  }
  console.log('✓ rollups refreshed\n');

  /* --- done -------------------------------------------------------------- */
  console.log('─'.repeat(58));
  console.log(`  School code   ${SCHOOL_CODE}`);
  console.log(`  Password      ${PASSWORD}   (same for every login)`);
  console.log('');
  for (const login of LOGINS) {
    console.log(`  ${login.email.padEnd(24)} ${login.roleName}`);
  }
  console.log('─'.repeat(58));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
