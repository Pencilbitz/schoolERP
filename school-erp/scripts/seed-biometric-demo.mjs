/**
 * Demo data for the biometric terminals screen — by pretending to BE the
 * terminals.
 *
 * ── Why this drives HTTP instead of inserting rows ─────────────────────────
 * Every number on `/attendance/devices` is a claim about hardware: this device
 * was last heard from at 09:04, it is holding 31 people, it has confirmed 27 of
 * them, these two fingerprints came back and that one never did. Inserting the
 * rows directly would produce a screen that looks populated and proves nothing —
 * and worse, it would produce combinations the protocol cannot actually make,
 * so the screens would be tuned against data no real device would ever send.
 *
 * So this script speaks ZKTeco's push protocol at the running server, the same
 * five calls a terminal on a wall makes:
 *
 *   GET  /iclock/cdata?SN=…&options=all       — handshake; sets "Connected"
 *   GET  /iclock/getrequest?SN=…              — collects what the ERP queued
 *   POST /iclock/devicecmd?SN=…               — reports each command's result
 *   POST /iclock/cdata?SN=…&table=OPERLOG     — sends back users and templates
 *   POST /iclock/cdata?SN=…&table=ATTLOG      — sends the punches
 *
 * Everything on the screen is therefore something a device actually said.
 *
 * ── The three terminals are three different failures ───────────────────────
 * A demo where everything is green teaches nobody what the screen is for. So
 * three roles are applied in order: the first terminal is healthy and chatty,
 * the second is healthy but has people on it who never enrolled a finger, and
 * the third was registered and never plugged in. Those are the three states a
 * school actually encounters, and each one renders a different panel.
 *
 * ── Why it adopts the terminals it finds ───────────────────────────────────
 * A school that already has devices registered — including a colleague's
 * fixture — does not want three more beside them with almost the same labels.
 * So the roles are applied to whatever is already there, oldest first, and the
 * defaults below are created only when the school has none. That also fixes the
 * failure this was written against: a fixture that set `punch_count` directly
 * and left no punches behind it, so the device card claimed eighteen thousand
 * punches while the register was empty.
 *
 *   npm run dev                                   # or point BASE elsewhere
 *   node scripts/seed-biometric-demo.mjs          # add it
 *   node scripts/seed-biometric-demo.mjs --clean  # take the traffic away again
 *
 * Re-running is safe: the punches are deduplicated by the tables' own unique
 * keys, and the terminals are matched rather than duplicated.
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

const BASE = process.env.BASE ?? 'http://localhost:3000';
const SCHOOL_CODE = process.env.SCHOOL ?? 'DEMO01';
const CLEAN = process.argv.includes('--clean');
/**
 * Just the poll, none of the seeding.
 *
 * A terminal that has not called in for five minutes reads as `Idle`, and a
 * demo left overnight is a screen full of amber. This is also how the queue
 * gets drained after something else has filled it — the fingerprint-limit rule
 * in 0265 queues a `delete_template` for every finger it trims, and those sit
 * there until a device collects them.
 */
const POLL = process.argv.includes('--poll');

const env = Object.fromEntries(
  readFileSync(new URL('../.env.local', import.meta.url).pathname, 'utf8')
    .split('\n')
    .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const say = (line) => console.log(line);
const step = (line) => console.log(`\n${line}`);

/* -------------------------------------------------------------------------- */
/* The three terminals                                                        */
/* -------------------------------------------------------------------------- */

/**
 * `enrolRate` is the fraction of the people on that device who have actually
 * put a finger or a face against their name. It is deliberately never 1 on the
 * staff room: "everybody is on the terminal and nobody has enrolled" is the
 * commonest real state of a school two days into an installation, and it is the
 * one the screen has a whole panel for.
 */
const ROLES = [
  {
    serial: 'ZZDEMO-GATE-01',
    label: 'Main gate',
    name: 'MB460-Gate',
    firmware: 'Ver 6.60 Aug 12 2024',
    /** Calls in, holds everybody, most have enrolled, and it files punches. */
    connects: true,
    enrolRate: 0.85,
    faces: true,
    punches: true,
    /**
     * A PIN the device holds that this ERP never put there. Every installation
     * has one — the vendor's test user — and it is the reason the "what the
     * terminals hold" tab starts at the hardware rather than at our records.
     */
    stranger: { pin: '900', name: 'ESSL TEST' },
  },
  {
    serial: 'ZZDEMO-STAFF-02',
    label: 'Staff room',
    name: 'K40-StaffRoom',
    firmware: 'Ver 6.60 Apr 03 2023',
    /** Healthy, but half the room never walked over to enrol. */
    connects: true,
    enrolRate: 0.45,
    faces: false,
    punches: false,
    stranger: null,
  },
  {
    serial: 'ZZDEMO-BACK-03',
    label: 'Back gate',
    /** Registered, never plugged in. Renders as "Not responding". */
    connects: false,
    enrolRate: 0,
    faces: false,
    punches: false,
    stranger: null,
  },
];

/* -------------------------------------------------------------------------- */
/* Talking to the endpoint the way a terminal does                            */
/* -------------------------------------------------------------------------- */

async function get(path, serial, params = {}) {
  const query = new URLSearchParams({ SN: serial, ...params });
  const response = await fetch(`${BASE}/iclock/${path}?${query}`);
  return response.text();
}

async function post(path, serial, body, params = {}) {
  const query = new URLSearchParams({ SN: serial, ...params });
  const response = await fetch(`${BASE}/iclock/${path}?${query}`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body,
  });
  return response.text();
}

/**
 * A template blob of about the right size.
 *
 * Not a real fingerprint — there is no such thing as a fake one that a sensor
 * would match — but the same shape and roughly the same weight, so the row is
 * stored, counted and restored exactly as a real one would be. That matters:
 * "restore fingerprints from another terminal" is a feature whose cost is
 * entirely about how big these are.
 */
const blob = (seed, size) =>
  Buffer.from(Array.from({ length: size }, (_, i) => (seed * 31 + i * 17) % 256)).toString('base64');

/** Deterministic pseudo-randomness, so a re-run produces the same demo. */
function rng(seed) {
  let value = seed;
  return () => {
    value = (value * 1103515245 + 12345) % 2147483648;
    return value / 2147483648;
  };
}

/* -------------------------------------------------------------------------- */
/* Clean                                                                      */
/* -------------------------------------------------------------------------- */

const { data: school } = await db
  .from('schools')
  .select('id, name, code')
  .eq('code', SCHOOL_CODE)
  .single();

if (!school) {
  console.error(`No school with code ${SCHOOL_CODE}.`);
  process.exit(1);
}

say(`School: ${school.name} (${school.code})`);
say(`Server: ${BASE}`);

/**
 * The terminals the roles get applied to, matched by what they are called.
 *
 * ── Why not simply oldest first ────────────────────────────────────────────
 * Because a fleet registered in one statement shares a `created_at` to the
 * microsecond, and Postgres is then free to return those rows in any order it
 * likes. The first run of this hung the "never plugged in" role on the main
 * gate and sent a fortnight of punches through the back door — which is not a
 * demo of anything, and worse, it changed on every re-run.
 *
 * So each role carries the words a school would use for it, and the terminal
 * whose label matches goes there. A main gate is the busy one because it is
 * called a main gate. Anything unmatched falls through in order, which is what
 * makes this work for a school whose terminals are called A, B and C.
 */
const { data: existing } = await db
  .from('biometric_devices')
  .select('id, serial_no, label, last_seen_at')
  .eq('school_id', school.id)
  .order('serial_no');

/** The words that mean "this is the one everybody walks past". */
const ROLE_WORDS = [
  ['main', 'front', 'entrance', 'reception', 'gate'],
  ['staff', 'senior', 'office', 'block', 'room'],
  ['back', 'rear', 'side', 'spare', 'store'],
];

function assignRoles(devices) {
  const pool = [...devices];
  const taken = [];

  // Two passes, and the order matters. The specific words are claimed first, so
  // "Back Gate" is not eaten by the main gate's own "gate" before the back
  // gate's role has had a look at it.
  for (const [index, words] of ROLE_WORDS.entries()) {
    const specific = words.slice(0, -1);
    const found = pool.findIndex((device) =>
      specific.some((word) => device.label.toLowerCase().includes(word)),
    );
    if (found >= 0) taken[index] = pool.splice(found, 1)[0];
  }

  for (const [index, words] of ROLE_WORDS.entries()) {
    if (taken[index]) continue;
    const found = pool.findIndex((device) =>
      words.some((word) => device.label.toLowerCase().includes(word)),
    );
    taken[index] = found >= 0 ? pool.splice(found, 1)[0] : pool.shift();
  }

  return taken;
}

const TERMINALS = (existing ?? []).length
  ? assignRoles(existing ?? [])
      .map((device, index) =>
        device
          ? {
              ...ROLES[index],
              id: device.id,
              serial: device.serial_no,
              // Their label, not ours. Whoever registered it named it after a
              // real place in a real building, and this script has no better
              // idea than the person who stood in front of it.
              label: device.label,
              adopted: true,
            }
          : null,
      )
      .filter(Boolean)
  : ROLES.map((role) => ({ ...role, adopted: false }));

if (CLEAN) {
  step('Removing the demo traffic');

  /**
   * What comes off, and what stays.
   *
   * The punches go: `device_id` is `on delete set null` and every punch also
   * carries `device_serial` as text, so deleting the device would leave them
   * behind as orphans claiming a terminal nobody can find. They are removed by
   * serial instead, explicitly.
   *
   * An ADOPTED terminal is not deleted. It was somebody else's before this
   * script touched it, and taking away the traffic is not a licence to take
   * away the device — its user list and templates go with it, since those are
   * `on delete cascade` and would otherwise describe traffic that no longer
   * exists.
   */
  const serials = TERMINALS.map((terminal) => terminal.serial);

  for (const table of ['staff_attendance_punches', 'student_attendance_punches']) {
    const { count } = await db
      .from(table)
      .delete({ count: 'exact' })
      .eq('school_id', school.id)
      .in('device_serial', serials);
    say(`  ${count ?? 0} punch(es) removed from ${table}`);
  }

  const adopted = TERMINALS.filter((terminal) => terminal.adopted);
  const mine = TERMINALS.filter((terminal) => !terminal.adopted);

  for (const terminal of adopted) {
    await db.from('biometric_credentials').delete().eq('device_id', terminal.id);
    await db
      .from('biometric_devices')
      .update({ punch_count: 0, last_punch_at: null })
      .eq('id', terminal.id);
    say(`  ${terminal.label} — templates and punch count cleared, terminal kept (not ours)`);
  }

  if (mine.length) {
    const { count: devices } = await db
      .from('biometric_devices')
      .delete({ count: 'exact' })
      .eq('school_id', school.id)
      .in('serial_no', mine.map((terminal) => terminal.serial));
    say(`  ${devices ?? 0} terminal(s) removed`);
  }

  say('\nDone. The enrolments and the sync rule are left alone — remove those on the screen.');
  process.exit(0);
}

/* -------------------------------------------------------------------------- */
/* 1. People on the terminals                                                 */
/* -------------------------------------------------------------------------- */

step('1. Making sure there are people to put on them');

const { data: staff } = await db
  .from('staff')
  .select('id, first_name, last_name')
  .eq('school_id', school.id)
  .eq('status', 'active');

// Students are enrolled through the same allocator the screen uses, one at a
// time, because that is the path the "add one person" dialog takes and it is
// worth exercising. A handful only: the point is that both punch tables fill,
// not that every child in the school has a finger on file.
const { data: students } = await db
  .from('students')
  .select('id, first_name, last_name')
  .eq('school_id', school.id)
  .eq('status', 'active')
  .eq('promoted', false)
  .limit(10);

for (const student of students ?? []) {
  const { data: already } = await db
    .from('biometric_enrolments')
    .select('id')
    .eq('student_id', student.id)
    .maybeSingle();
  if (already) continue;

  const { data: pin } = await db.rpc('next_biometric_pin', { p_school: school.id });
  await db
    .from('biometric_enrolments')
    .insert({ school_id: school.id, student_id: student.id, device_pin: pin });
}

const { data: enrolments } = await db
  .from('biometric_enrolments')
  .select('id, device_pin, staff_id, student_id')
  .eq('school_id', school.id);

const nameById = new Map([
  ...(staff ?? []).map((row) => [row.id, `${row.first_name} ${row.last_name ?? ''}`.trim()]),
  ...(students ?? []).map((row) => [row.id, `${row.first_name} ${row.last_name ?? ''}`.trim()]),
]);

const roll = (enrolments ?? [])
  .map((row) => ({
    pin: row.device_pin,
    name: nameById.get(row.staff_id ?? row.student_id) ?? `PIN ${row.device_pin}`,
    isStaff: Boolean(row.staff_id),
  }))
  .sort((a, b) => Number(a.pin) - Number(b.pin));

say(`  ${roll.filter((p) => p.isStaff).length} staff and ${roll.filter((p) => !p.isStaff).length} students hold a number`);

/* -------------------------------------------------------------------------- */
/* 2. Register the terminals                                                  */
/* -------------------------------------------------------------------------- */

step('2. The terminals');

for (const terminal of TERMINALS) {
  if (terminal.adopted) {
    say(`  ${terminal.label} (${terminal.serial}) — adopted`);
    continue;
  }

  const { data, error } = await db
    .from('biometric_devices')
    .insert({ school_id: school.id, serial_no: terminal.serial, label: terminal.label })
    .select('id')
    .single();

  if (error) {
    console.error(`  ${terminal.label} — ${error.message}`);
    continue;
  }

  terminal.id = data.id;
  // Registering it is what queues the whole roll onto it — 0090's trigger, not
  // anything this script does.
  say(`  ${terminal.label} — registered, and the roll is queued for it`);
}

/* -------------------------------------------------------------------------- */
/* 3. Each terminal calls in                                                  */
/* -------------------------------------------------------------------------- */

step('3. The terminals call in');

/**
 * One terminal's poll cycle: say hello, then collect and acknowledge until the
 * server has nothing left.
 *
 * `getrequest` caps how much it hands over per reply, so one poll is never
 * enough for a school with forty people on the wall — and a command that is
 * handed out but never acknowledged sits at `sent` for the whole reply grace
 * period, invisible to the next poll. That is why this acknowledges every
 * batch before asking for the next one, and why an empty reply is the only
 * thing that ends the loop.
 */
async function pollUntilEmpty(terminal) {
  await get('cdata', terminal.serial, { options: 'all', pushver: '2.4.1', language: '69' });

  let collected = 0;
  for (let poll = 0; poll < 60; poll += 1) {
    const reply = await get('getrequest', terminal.serial);
    const ids = reply
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('C:'))
      // `C:<id>:<body>`. The body can hold colons and tabs of its own, so the
      // id is taken as the second field and nothing else is parsed.
      .map((line) => line.split(':')[1])
      .filter(Boolean);

    if (ids.length === 0) return collected;
    collected += ids.length;

    // `Return=0` is the device saying it did what it was told — the only thing
    // that can honestly mark a command done, and for a `push_user` the only
    // thing that can set `confirmed_at` on the person.
    await post(
      'devicecmd',
      terminal.serial,
      ids.map((id) => `ID=${id}&Return=0&CMD=DATA`).join('\n') + '\n',
    );
  }

  return collected;
}

for (const terminal of TERMINALS) {
  if (!terminal.connects) {
    say(`  ${terminal.label} — left unplugged on purpose`);
    continue;
  }

  const collected = await pollUntilEmpty(terminal);
  say(`  ${terminal.label} — handshake, then ${collected} instruction(s) collected and acknowledged`);
}

if (POLL) {
  say('\nPolled only — nothing was seeded.');
  process.exit(0);
}

/* -------------------------------------------------------------------------- */
/* 4. And say what they are holding                                           */
/* -------------------------------------------------------------------------- */

step('4. The terminals report what they hold');

for (const terminal of TERMINALS) {
  if (!terminal.connects) continue;

  const random = rng(terminal.serial.length * 7919);
  const lines = [];
  let fingerprints = 0;
  let faces = 0;

  for (const person of roll) {
    lines.push(
      `USER PIN=${person.pin}\tName=${person.name.slice(0, 24)}\tPri=0\tPasswd=\tCard=\tGrp=1\tTZ=0000000000000000`,
    );

    if (random() > terminal.enrolRate) continue;

    // Two fingers where somebody enrolled properly, one where they were in a
    // hurry. Both happen, and the count is what the screen shows.
    const count = random() > 0.35 ? 2 : 1;
    for (let finger = 0; finger < count; finger += 1) {
      lines.push(
        `FP PIN=${person.pin}\tFID=${finger}\tSize=1404\tValid=1\tTMP=${blob(Number(person.pin) + finger, 96)}`,
      );
      fingerprints += 1;
    }

    if (terminal.faces && random() > 0.7) {
      lines.push(
        `FACE PIN=${person.pin}\tFID=50\tSIZE=1024\tVALID=1\tTMP=${blob(Number(person.pin) + 500, 96)}`,
      );
      faces += 1;
    }
  }

  if (terminal.stranger) {
    lines.push(
      `USER PIN=${terminal.stranger.pin}\tName=${terminal.stranger.name}\tPri=14\tPasswd=\tCard=\tGrp=1\tTZ=0000000000000000`,
    );
    lines.push(
      `FP PIN=${terminal.stranger.pin}\tFID=0\tSize=1404\tValid=1\tTMP=${blob(4242, 96)}`,
    );
    fingerprints += 1;
  }

  await post('cdata', terminal.serial, lines.join('\n') + '\n', { table: 'OPERLOG' });

  // And what the DEVICE says its own totals are. Kept apart from what it has
  // actually handed over, because when the two disagree a sync did not finish —
  // and that disagreement is a thing the screen is built to show.
  await post(
    'cdata',
    terminal.serial,
    [
      `~DeviceName=${terminal.name}`,
      `FirmVer=${terminal.firmware}`,
      `UserCount=${roll.length + (terminal.stranger ? 1 : 0)}`,
      `FPCount=${fingerprints}`,
      `FaceCount=${faces}`,
    ].join('\n'),
    { table: 'OPTIONS' },
  );

  say(
    `  ${terminal.label} — ${roll.length + (terminal.stranger ? 1 : 0)} people, ${fingerprints} fingerprint(s), ${faces} face(s)`,
  );
}

/* -------------------------------------------------------------------------- */
/* 5. And the punches                                                         */
/* -------------------------------------------------------------------------- */

step('5. Two weeks of punches from the busiest terminal');

/**
 * Ten school days back from today, weekends skipped.
 *
 * Built backwards from today rather than from a fixed date so the demo is
 * always about the fortnight somebody is looking at. Sunday and Saturday are
 * dropped because a register with weekend attendance in it reads as broken
 * before anybody has looked at a number.
 */
function schoolDays(count) {
  const days = [];
  const cursor = new Date();
  while (days.length < count) {
    const day = cursor.getDay();
    if (day !== 0 && day !== 6) days.push(new Date(cursor));
    cursor.setDate(cursor.getDate() - 1);
  }
  return days.reverse();
}

const clock = (date, hour, minute) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(Math.floor(Math.random() * 60)).padStart(2, '0')}`;

const gate = TERMINALS.find((terminal) => terminal.punches) ?? TERMINALS[0];
const random = rng(20260831);
const punches = [];

for (const date of schoolDays(10)) {
  for (const person of roll) {
    // Somebody is away roughly one day in twelve. Without absences the register
    // is a wall of green and the reports have nothing to report.
    if (random() < 0.08) continue;

    // Most arrive in the ten minutes either side of the bell; one in six is
    // late, which is what makes the late-comers report say anything.
    const late = random() < 0.16;
    const inHour = late ? 9 : 8;
    const inMinute = late ? 5 + Math.floor(random() * 25) : 35 + Math.floor(random() * 25);

    // Verify mode 1 is a finger, 15 is the camera. Both appear on a gate that
    // has faces enrolled, and the register shows which recognised them.
    const verify = person.isStaff && random() > 0.75 ? '15' : '1';
    punches.push(`${person.pin}\t${clock(date, inHour, inMinute)}\t0\t${verify}\t1\t0`);

    // Staff punch out; the children are marked by the morning punch alone,
    // which is how most schools actually run a gate.
    if (person.isStaff) {
      punches.push(
        `${person.pin}\t${clock(date, 15 + Math.floor(random() * 2), Math.floor(random() * 59))}\t1\t${verify}\t1\t0`,
      );
    }
  }
}

// Sent in batches, the way a terminal flushes a buffer after a network drop.
for (let i = 0; i < punches.length; i += 200) {
  const batch = punches.slice(i, i + 200);
  const reply = await post('cdata', gate.serial, batch.join('\n') + '\n', { table: 'ATTLOG' });
  say(`  batch of ${batch.length} → ${reply.trim()}`);
}

/* -------------------------------------------------------------------------- */
/* Make the counter agree with the punches                                    */
/* -------------------------------------------------------------------------- */

/**
 * `punch_count` is what the device card reads as "punches filed", and it is
 * maintained incrementally by the ingest path — which is right for a real
 * terminal and wrong for a re-run of this script, because a re-sent punch is a
 * duplicate and adds nothing. Reset it up front and it would stay at zero
 * forever; leave it alone and it carries whatever a previous fixture invented.
 *
 * So it is reconciled at the end against the rows that actually exist. That is
 * the only definition of the number that cannot drift, and it repairs a device
 * claiming eighteen thousand punches with none behind it.
 */
step('6. Reconciling the punch counters');

for (const terminal of TERMINALS) {
  const [{ count: staffFiled }, { count: studentFiled }] = await Promise.all([
    db
      .from('staff_attendance_punches')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', school.id)
      .eq('device_serial', terminal.serial),
    db
      .from('student_attendance_punches')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', school.id)
      .eq('device_serial', terminal.serial),
  ]);

  const filed = (staffFiled ?? 0) + (studentFiled ?? 0);

  const { data: latest } = await db
    .from('staff_attendance_punches')
    .select('punched_at')
    .eq('device_serial', terminal.serial)
    .order('punched_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  await db
    .from('biometric_devices')
    .update({ punch_count: filed, last_punch_at: latest?.punched_at ?? null })
    .eq('id', terminal.id);

  say(`  ${terminal.label} — ${filed} punch(es) on record`);
}

/* -------------------------------------------------------------------------- */
/* What it all came to                                                        */
/* -------------------------------------------------------------------------- */

step('What the screens will now show');

const counts = await Promise.all([
  db.from('biometric_devices').select('*', { count: 'exact', head: true }).eq('school_id', school.id),
  db.from('biometric_enrolments').select('*', { count: 'exact', head: true }).eq('school_id', school.id),
  db.from('biometric_device_users').select('*', { count: 'exact', head: true }).eq('school_id', school.id),
  db.from('biometric_credentials').select('id', { count: 'exact', head: true }).eq('school_id', school.id),
  db.from('staff_attendance_punches').select('*', { count: 'exact', head: true }).eq('school_id', school.id),
  db.from('student_attendance_punches').select('*', { count: 'exact', head: true }).eq('school_id', school.id),
  db.from('staff_attendance_days').select('*', { count: 'exact', head: true }).eq('school_id', school.id),
]);

const [devices, mapped, onDevices, templates, staffPunches, studentPunches, days] = counts.map(
  (result) => result.count ?? 0,
);

say(`  terminals              ${devices}`);
say(`  people with a number   ${mapped}`);
say(`  rows on the hardware   ${onDevices}`);
say(`  templates stored       ${templates}`);
say(`  staff punches          ${staffPunches}`);
say(`  student punches        ${studentPunches}`);
say(`  staff days rolled up   ${days}`);

say('\nOpen /attendance/devices — and /attendance/staff for the register they built.');
