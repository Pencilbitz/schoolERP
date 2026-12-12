/**
 * Ten demo schools behind ONE login.
 *
 * admin1@gmail.com / Admin@123 is an admin member of Demo School 1–10 through
 * `school_members` (0195), so sign-in shows the school chooser with all ten.
 *
 * Re-runnable and non-destructive: an existing user or school is reused, never
 * deleted; memberships are upserted.
 *
 *   node scripts/seed-10-demo-schools.mjs
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const EMAIL = 'admin1@gmail.com';
const PASSWORD = 'Admin@123';
const ADMIN_NAME = 'Demo Admin';

// DEMOSCH, not DEMO: DEMO01 is already the Greenwood tenant from seed-demo.mjs.
const SCHOOLS = Array.from({ length: 10 }, (_, i) => ({
  code: `DEMOSCH${String(i + 1).padStart(2, '0')}`,
  name: `Demo School ${i + 1}`,
}));

function env() {
  const raw = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
  const values = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) values[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1');
  }
  return values;
}

const { NEXT_PUBLIC_SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: KEY } = env();
if (!URL_ || !KEY || KEY === '[SENSITIVE]') {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(1);
}

const db = createClient(URL_, KEY, { auth: { persistSession: false } });

function check(label, { data, error }) {
  if (error) {
    console.error(`✗ ${label}:`, error.message);
    process.exit(1);
  }
  return data;
}

async function findUserByEmail(email) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email);
    if (hit || data.users.length < 1000) return hit ?? null;
  }
}

async function ensureUser() {
  const existing = await findUserByEmail(EMAIL);
  if (existing) {
    // No password write: it would end every session this login holds (the
    // app on somebody's phone included) and undo a password its user chose.
    check('confirm email', await db.auth.admin.updateUserById(existing.id, { email_confirm: true }));
    console.log(`· reusing existing user ${EMAIL}`);
    return existing.id;
  }
  const created = check(
    'create user',
    await db.auth.admin.createUser({
      email: EMAIL,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { full_name: ADMIN_NAME },
    }),
  );
  console.log(`✓ created user ${EMAIL}`);
  return created.user.id;
}

async function ensureSchool({ code, name }) {
  const found = check('find school', await db.from('schools').select('id').eq('code', code).maybeSingle());
  if (found) return { id: found.id, isNew: false };

  // The insert trigger seeds roles, settings and a trial subscription.
  const school = check(
    `create ${code}`,
    await db
      .from('schools')
      .insert({ name, code, board: 'CBSE', academic_year: '2026-2027', address: 'Bengaluru' })
      .select('id')
      .single(),
  );

  check(
    `session ${code}`,
    await db.from('academic_sessions').insert({
      school_id: school.id,
      name: '2026-2027',
      start_date: '2026-04-01',
      end_date: '2027-03-31',
      is_active: true,
      admission_enabled: true,
    }),
  );
  return { id: school.id, isNew: true };
}

async function ensureAdminMembership(userId, schoolId, code) {
  const role = check(
    `admin role ${code}`,
    await db.from('roles').select('id').eq('school_id', schoolId).eq('name', 'Administrator').maybeSingle(),
  );

  const member = check(
    `membership ${code}`,
    await db
      .from('school_members')
      .upsert(
        { user_id: userId, school_id: schoolId, coarse_role: 'admin', is_active: true },
        { onConflict: 'user_id,school_id' },
      )
      .select('id')
      .single(),
  );

  if (role) {
    check(
      `member role ${code}`,
      await db
        .from('school_member_roles')
        .upsert({ member_id: member.id, role_id: role.id }, { onConflict: 'member_id,role_id' }),
    );
  }
  return role?.id ?? null;
}

async function main() {
  console.log(`Seeding 10 demo schools into ${URL_}\n`);
  const userId = await ensureUser();

  let first = null;
  for (const cfg of SCHOOLS) {
    const school = await ensureSchool(cfg);
    const roleId = await ensureAdminMembership(userId, school.id, cfg.code);
    if (!first) first = { schoolId: school.id, roleId };
    console.log(`✓ ${cfg.code}  ${cfg.name.padEnd(16)} ${school.isNew ? 'created' : 'existing'}`);
  }

  // The profile is the ACTIVE membership; sign-in re-points it via the chooser.
  check(
    'bind profile',
    await db
      .from('profiles')
      .update({ school_id: first.schoolId, role: 'admin', role_id: first.roleId, full_name: ADMIN_NAME })
      .eq('id', userId),
  );

  const doors = check('verify', await db.rpc('memberships_for', { p_user: userId }));
  console.log(`\n✓ ${EMAIL} can enter ${doors.length} school(s)`);
  console.log('─'.repeat(50));
  console.log(`  Email     ${EMAIL}`);
  console.log(`  Password  ${PASSWORD}`);
  console.log('─'.repeat(50));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
