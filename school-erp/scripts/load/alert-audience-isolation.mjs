/**
 * Does one family ever receive another family's alert?
 *
 *   node --experimental-strip-types --no-warnings \
 *        --import ./scripts/load/worker-register.mjs \
 *        scripts/load/alert-audience-isolation.mjs [--children=40]
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * OI-32: the alert sweep resolves an audience once PER CHILD. Batching that —
 * asking for every child's guardians in one read and splitting the answer up
 * again — is the obvious optimisation and the dangerous one, because the way it
 * fails is a parent being told about somebody else's child. Session I fixed the
 * half that carries no such risk (the rule's roll) and deliberately left this
 * half alone, recording the reason:
 *
 *     "It needs a harness that proves no family receives another family's
 *      message before anybody reorganises that code. That is a test-harness
 *      task, not a performance one."
 *
 * **This is that harness.** It does not make anything faster. It makes the
 * change safe to attempt, and it will keep being the thing that says so.
 *
 * ── The assertion ──────────────────────────────────────────────────────────
 * `message_outbox` stamps every queued message with the entity it is about
 * (`entity_type`, `entity_id`). So the claim is exact and mechanical:
 *
 *     for every queued row about a student,
 *       its `recipient` belongs to a guardian of THAT student
 *
 * No sampling, no eyeballing: every row is checked, and a single crossover
 * fails the run and names both children.
 *
 * ── Why it queues and never sends ──────────────────────────────────────────
 * It fires real alerts into `message_outbox` and then reads the rows. Nothing
 * drains them — the harness deletes them itself — so no gateway is called and no
 * real person is contacted. The probe school and everybody in it are removed at
 * the end with `purge_school_batched` (0477).
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const args = process.argv.slice(2);
const CHILDREN = Number(args.find((a) => a.startsWith('--children='))?.slice(11) ?? 40);
/**
 * Deliberately break the isolation, to prove this harness can see it break.
 *
 * Links the FIRST guardian to the SECOND child as well, so that guardian is a
 * legitimate recipient for two children while `ownerOf` still knows them as the
 * parent of one. A harness nobody has watched fail is not evidence of anything.
 */
const INJECT = args.includes('--inject-crossover');
const SCHOOL_CODE = 'ZZISOL';
const EVENT = 'student.birthday';

const env = Object.fromEntries(
  readFileSync(new URL('../../.env.local', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]),
);
for (const [k, v] of Object.entries(env)) if (!process.env[k]) process.env[k] = v;

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const say = (line) => console.log(line);
const fail = (line) => {
  console.log(line);
  process.exitCode = 1;
};

/* -------------------------------------------------------------------------- */
/* The school this runs in — created here, removed at the end                 */
/* -------------------------------------------------------------------------- */

async function school() {
  const { data: found } = await admin
    .from('schools')
    .select('id')
    .eq('code', SCHOOL_CODE)
    .maybeSingle();
  if (found) return found.id;

  const { data, error } = await admin
    .from('schools')
    .insert({ code: SCHOOL_CODE, name: 'Alert isolation probe (throwaway)' })
    .select('id')
    .single();
  if (error) throw new Error(`could not create the probe school: ${error.message}`);
  return data.id;
}

const schoolId = await school();
say(`─── alert audience isolation ───\nprobe school ${SCHOOL_CODE} = ${schoolId}`);

/* Anything a previous run left. Scoped, always. */
await admin.from('message_outbox').delete().eq('school_id', schoolId);

/* -------------------------------------------------------------------------- */
/* One child, one guardian, one unique number each                            */
/* -------------------------------------------------------------------------- */

const { data: students, error: studentError } = await admin
  .from('students')
  .insert(
    Array.from({ length: CHILDREN }, (_, i) => ({
      school_id: schoolId,
      first_name: 'Isolation',
      last_name: `Child${String(i + 1).padStart(3, '0')}`,
      status: 'active',
    })),
  )
  .select('id, last_name');
if (studentError) throw new Error(`students: ${studentError.message}`);

/**
 * A distinct, dialable number per family.
 *
 * Distinct is the whole point: if two families shared a number, a crossover
 * would be invisible to the assertion below — which is exactly the mistake a
 * careless version of this harness would make.
 */
const { data: guardians, error: guardianError } = await admin
  .from('guardians')
  .insert(
    students.map((student, i) => ({
      school_id: schoolId,
      full_name: `Parent of ${student.last_name}`,
      phone: `+9199${String(100000 + i).padStart(8, '0')}`,
      relation: 'father',
      is_active: true,
    })),
  )
  .select('id, phone, full_name');
if (guardianError) throw new Error(`guardians: ${guardianError.message}`);

const links = students.map((student, i) => ({
  school_id: schoolId,
  guardian_id: guardians[i].id,
  student_id: student.id,
  relation: 'father',
  is_primary: true,
}));

if (INJECT && students.length > 1) {
  links.push({
    school_id: schoolId,
    guardian_id: guardians[0].id,
    student_id: students[1].id,
    relation: 'father',
    is_primary: false,
  });
}

const { error: linkError } = await admin.from('guardian_students').insert(links);
if (linkError) throw new Error(`guardian_students: ${linkError.message}`);

/** phone -> the one student that phone is allowed to hear about */
const ownerOf = new Map(guardians.map((g, i) => [g.phone, students[i].id]));
const nameOf = new Map(students.map((s) => [s.id, s.last_name]));

say(`seeded ${students.length} children, one guardian each, all numbers distinct`);
if (INJECT) say('  ! crossover INJECTED — the first parent is also linked to the second child');

/* -------------------------------------------------------------------------- */
/* The rule and the words                                                     */
/* -------------------------------------------------------------------------- */

await admin.from('communication_alert_rules').upsert(
  {
    school_id: schoolId,
    event_key: EVENT,
    is_enabled: true,
    channels: ['sms'],
    audience: 'parents',
    send_hour: 9,
  },
  { onConflict: 'school_id,event_key' },
);

await admin.from('communication_templates').upsert(
  {
    school_id: schoolId,
    name: 'Isolation probe',
    title: 'Birthday',
    body: 'Many happy returns to {{student_name}}.',
    channel: 'sms',
    event_key: EVENT,
    is_active: true,
  },
  { onConflict: 'school_id,event_key,channel' },
);

/* -------------------------------------------------------------------------- */
/* Fire one alert per child, exactly as the sweep does                        */
/* -------------------------------------------------------------------------- */

const { fireAlert, newAlertSweep } = await import('@/features/communication/alert-dispatch');

const sweep = newAlertSweep();
let queued = 0;

for (const student of students) {
  const result = await fireAlert(EVENT, {
    elevated: { schoolId },
    sweep,
    studentIds: [student.id],
    entity: { type: 'students', id: student.id },
    vars: { student_name: student.last_name },
  });
  queued += result.queued;
}

say(`fired ${students.length} alerts, ${queued} message(s) queued`);

/* -------------------------------------------------------------------------- */
/* The assertion: every message went to its own family                        */
/* -------------------------------------------------------------------------- */

const { data: rows } = await admin
  .from('message_outbox')
  .select('recipient, entity_type, entity_id, body')
  .eq('school_id', schoolId);

let checked = 0;
let crossovers = 0;
let unattributed = 0;

for (const row of rows ?? []) {
  if (row.entity_type !== 'students' || !row.entity_id) {
    unattributed += 1;
    continue;
  }
  checked += 1;

  const allowed = ownerOf.get(row.recipient);
  if (allowed === undefined) {
    crossovers += 1;
    fail(`  ✗ ${row.recipient} is not a guardian in this school at all`);
    continue;
  }
  if (allowed !== row.entity_id) {
    crossovers += 1;
    fail(
      `  ✗ CROSSOVER: ${row.recipient} (parent of ${nameOf.get(allowed)}) ` +
        `was sent an alert about ${nameOf.get(row.entity_id) ?? row.entity_id}`,
    );
  }
}

say('');
say(`  queued rows        ${rows?.length ?? 0}`);
say(`  attributed         ${checked}`);
say(`  unattributed       ${unattributed}${unattributed ? '   <- no entity stamp; cannot be checked' : ''}`);
say(`  crossovers         ${crossovers}`);

/* -------------------------------------------------------------------------- */
/* Teardown                                                                   */
/* -------------------------------------------------------------------------- */

/*
 * A moment before tearing down.
 *
 * `fireAlert` writes its own log entry without the caller awaiting it, so a
 * late insert can land after this script has finished reading — and if the
 * school is already gone it fails a foreign key and prints a warning that looks
 * like a defect in the code under test. It is not: it is this harness pulling
 * the floor out. Worth knowing, because the same shape would confuse anybody
 * writing the next one.
 */
await new Promise((resolve) => setTimeout(resolve, 1500));

await admin.from('message_log').delete().eq('school_id', schoolId);
await admin.from('communication_alert_log').delete().eq('school_id', schoolId);
await admin.from('message_outbox').delete().eq('school_id', schoolId);
await admin.from('guardian_students').delete().eq('school_id', schoolId);
await admin.from('guardians').delete().eq('school_id', schoolId);
await admin.from('students').delete().eq('school_id', schoolId);
await admin.from('communication_templates').delete().eq('school_id', schoolId);
await admin.from('communication_alert_rules').delete().eq('school_id', schoolId);
await admin.from('schools').delete().eq('id', schoolId);

const { count: left } = await admin
  .from('schools')
  .select('id', { count: 'exact', head: true })
  .eq('code', SCHOOL_CODE);
say(`\ntorn down — probe school rows remaining: ${left ?? 0}`);

if (crossovers > 0) {
  say('\nFAILED — a family was told about somebody else’s child.\n');
  process.exit(1);
}
if (checked === 0) {
  say('\nINCONCLUSIVE — nothing was queued, so nothing was proved.');
  say('Check that the rule, the template and the guardians all exist.\n');
  process.exit(1);
}
say('\nPASSED — every alert reached only the family it was about.\n');
