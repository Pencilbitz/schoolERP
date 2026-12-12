/**
 * Approves every pending face registration in the demo school.
 *
 * `decide_face_enrolment` needs a signed-in approver (attendance:approve) who
 * is not the subject, one call per person. For the demo school that is busy
 * work, so this does the same thing with the service-role key, keeping the
 * RPC's rules that matter for data integrity:
 *
 *   - an enrolment with no face reading (no descriptor, no sample descriptors)
 *     is SKIPPED — approving it would give a face that can never match;
 *   - the person's current approved face steps down to 'replaced' FIRST, so
 *     the one-approved-per-person unique index never sees two;
 *   - the person gets the same "Your face is approved" notification.
 *
 * It does NOT apply the school's enrolment agreement bar — it is for demo data.
 *
 *   node scripts/approve-demo-face-enrolments.mjs            # dry run: list only
 *   node scripts/approve-demo-face-enrolments.mjs --apply    # approve them
 *   SCHOOL=DEMO01 node scripts/approve-demo-face-enrolments.mjs --apply
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url).pathname, 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
    }),
);

const SCHOOL_CODE = process.env.SCHOOL ?? 'DEMO';
const APPLY = process.argv.includes('--apply');
const NOTE = 'Approved for the demo school.';

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const die = (msg, err) => {
  console.error(msg, err?.message ?? err ?? '');
  process.exit(1);
};

const { data: school, error: schoolErr } = await db
  .from('schools')
  .select('id, name, code')
  .eq('code', SCHOOL_CODE)
  .maybeSingle();
if (schoolErr) die('Could not read schools:', schoolErr);
if (!school) die(`No school with code ${SCHOOL_CODE}.`);
console.log(`School: ${school.name} (${school.code})`);

const { data: pending, error: pendErr } = await db
  .from('face_enrolments')
  .select('id, staff_id, descriptor, created_at, staff:staff_id(first_name, last_name, profile_id)')
  .eq('school_id', school.id)
  .eq('status', 'pending')
  .order('created_at');
if (pendErr) die('Could not read pending enrolments:', pendErr);
if (!pending.length) {
  console.log('No pending face registrations.');
  process.exit(0);
}

// Which pending enrolments have a face reading in their samples?
const { data: samples, error: sampErr } = await db
  .from('face_enrolment_samples')
  .select('enrolment_id')
  .in('enrolment_id', pending.map((p) => p.id))
  .not('descriptor', 'is', null);
if (sampErr) die('Could not read enrolment samples:', sampErr);
const withSamples = new Set(samples.map((s) => s.enrolment_id));

const nameOf = (p) =>
  [p.staff?.first_name, p.staff?.last_name].filter(Boolean).join(' ') || p.staff_id;

let approved = 0;
let skipped = 0;
for (const p of pending) {
  const usable = p.descriptor != null || withSamples.has(p.id);
  if (!usable) {
    console.log(`  SKIP  ${nameOf(p)} — no face reading; they must register again`);
    skipped++;
    continue;
  }
  if (!APPLY) {
    console.log(`  would approve  ${nameOf(p)}`);
    continue;
  }

  const now = new Date().toISOString();
  const { error: stepErr } = await db
    .from('face_enrolments')
    .update({ status: 'replaced', updated_at: now })
    .eq('school_id', school.id)
    .eq('staff_id', p.staff_id)
    .eq('status', 'approved')
    .neq('id', p.id);
  if (stepErr) {
    console.error(`  FAIL  ${nameOf(p)} — could not retire old face:`, stepErr.message);
    continue;
  }

  const { error: apprErr } = await db
    .from('face_enrolments')
    .update({ status: 'approved', decided_at: now, decision_note: NOTE })
    .eq('id', p.id)
    .eq('status', 'pending');
  if (apprErr) {
    console.error(`  FAIL  ${nameOf(p)}:`, apprErr.message);
    continue;
  }

  if (p.staff?.profile_id) {
    const { error: nErr } = await db.rpc('notify_users', {
      p_user_ids: [p.staff.profile_id],
      p_title: 'Your face is approved',
      p_body: 'You can now mark your attendance with your face.',
      p_kind: 'success',
      p_category: 'attendance',
      p_link: '/dashboard',
      p_entity_type: 'face_enrolment',
      p_entity_id: p.id,
    });
    if (nErr) console.warn(`        (notification not sent: ${nErr.message})`);
  }

  console.log(`  OK    ${nameOf(p)}`);
  approved++;
}

console.log(
  APPLY
    ? `\nApproved ${approved}, skipped ${skipped}, of ${pending.length} pending.`
    : `\nDry run: ${pending.length - skipped} would be approved, ${skipped} skipped. Re-run with --apply.`,
);
