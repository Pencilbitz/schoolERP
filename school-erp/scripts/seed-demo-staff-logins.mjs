#!/usr/bin/env node
/**
 * DEMO fixture — give the staff a family actually messages a portal login.
 *
 * `/parent/chat`'s "New" dialog lists the caller's children's class teacher and
 * subject teachers, the principal and the school office (`chat_parent_directory`,
 * 0404). Every one of those is resolved through `staff.profile_id`, because a
 * conversation is between profiles and a staff RECORD is only an HR row.
 *
 * On DEMO, 13 of 17 staff had `profile_id = null` — including Rekha Pillai, who
 * is LKG A's class teacher, and Kavita Deshpande, the principal. So the dialog
 * correctly showed one name (the receptionist) and looked exactly like a broken
 * feature. This mints the five logins that make each of the four buckets
 * render, and is idempotent: a staff row that already has a profile is skipped,
 * and an auth user that already exists is relinked rather than duplicated.
 *
 *   node scripts/seed-demo-staff-logins.mjs
 */

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const SCHOOL_ID = '823f00d4-8f79-40c7-bcf2-837285bd0b6e'; // Demo
const PASSWORD = 'Demo@12345';

/** One per bucket the parent picker draws, so every heading has a body. */
const TARGETS = [
  { name: 'Rekha Pillai', email: 'rekha.pillai@demo.school', role: 'teacher' }, // LKG A class teacher + 3 subjects
  { name: 'Girish Hegde', email: 'girish.hegde@demo.school', role: 'teacher' }, // English + Art, AND Office Manager
  { name: 'Meena Raghavan', email: 'meena.raghavan@demo.school', role: 'teacher' }, // Physical Education
  { name: 'Kavita Deshpande', email: 'kavita.deshpande@demo.school', role: 'staff' }, // Principal
  { name: 'Pooja Sawant', email: 'pooja.sawant@demo.school', role: 'staff' }, // Receptionist
];

function env() {
  const raw = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
  return Object.fromEntries(
    raw
      .split('\n')
      .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
      .map((line) => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1).trim()]),
  );
}

const e = env();
const admin = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

/** The auth user for this address, created if it is not there yet. */
async function ensureAuthUser(email, fullName) {
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: fullName, role: 'staff' },
  });
  if (!error) return { id: created.user.id, made: true };

  // Re-running the script must not fail on its own previous run. `listUsers`
  // rather than a lookup by address: the admin API has no get-by-email.
  if (!/already/i.test(error.message)) throw error;
  for (let page = 1; page <= 20; page += 1) {
    const { data } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    const hit = (data?.users ?? []).find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit) return { id: hit.id, made: false };
    if ((data?.users ?? []).length < 200) break;
  }
  throw new Error(`"${email}" exists in auth but could not be found by listUsers`);
}

let linked = 0;
for (const target of TARGETS) {
  const [first, ...rest] = target.name.split(' ');
  const last = rest.join(' ');

  const { data: staff } = await admin
    .from('staff')
    .select('id, profile_id, phone, role_id, designation')
    .eq('school_id', SCHOOL_ID)
    .eq('first_name', first)
    .eq('last_name', last)
    .maybeSingle();

  if (!staff) {
    console.log(`skip  ${target.name} — no staff row on DEMO`);
    continue;
  }
  if (staff.profile_id) {
    console.log(`skip  ${target.name} — already linked to ${staff.profile_id}`);
    continue;
  }

  const user = await ensureAuthUser(target.email, target.name);

  const { error: profileError } = await admin.from('profiles').upsert({
    id: user.id,
    email: target.email,
    full_name: target.name,
    phone: staff.phone,
    role: target.role,
    role_id: staff.role_id,
    school_id: SCHOOL_ID,
    is_active: true,
  });
  if (profileError) throw profileError;

  // `iam.current_staff_id()` resolves an employee's own row through this — so
  // without it the login exists but owns no leave, no shifts and no timetable.
  const { error: linkError } = await admin
    .from('staff')
    .update({ profile_id: user.id, login_enabled: true })
    .eq('id', staff.id)
    .eq('school_id', SCHOOL_ID);
  if (linkError) throw linkError;

  linked += 1;
  console.log(`ok    ${target.name.padEnd(18)} ${target.designation ?? ''} -> ${target.email} (${user.made ? 'new' : 'relinked'})`);
}

console.log(`\n${linked} linked. Password on all of them: ${PASSWORD}`);
