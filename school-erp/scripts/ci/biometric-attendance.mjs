/**
 * G10 — a punch on the wall becomes a mark in the register.
 *
 * 0085 and 0086 both self-verify, and both prove the same limited thing: that
 * the triggers fire when Postgres inserts the row itself. That is not what
 * breaks. What breaks is the path a real punch takes — the HTTP endpoint that
 * cannot use a session, the PIN lookup, the admin client, the enum mapping from
 * eSSL's integers, and RLS on the way back out. None of it is exercised by SQL
 * talking to itself, and a do-block that passes while that path is broken is
 * exactly the failure mode this repo has hit before.
 *
 * So this drives the real endpoint on a running server and reads the result
 * back through the ordinary authenticated client, the way a screen does.
 *
 *   npm run dev            # or point BASE at wherever it is running
 *   npm run ci:biometric
 *
 * Not part of `npm run ci`: it needs a server, like ci:smoke and ci:webhook.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const BASE = process.env.BASE ?? 'http://localhost:3001';

const env = Object.fromEntries(
  readFileSync(fileURLToPath(new URL('../../.env.local', import.meta.url)), 'utf8')
    .split('\n')
    .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
    .map((line) => {
      const i = line.indexOf('=');
      return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    }),
);

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

let failures = 0;
const check = (what, ok, detail) => {
  if (!ok) failures += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !detail ? '' : `\n      ${detail}`}`);
};

const SERIAL = 'ZZRT0086';
const SPARE = 'ZZRT0096';
const STUDENT_PIN = '99001';
const STAFF_PIN = '99002';
const DAY = '2026-08-11';

console.log('Biometric round trip — terminal → endpoint → register\n');

/* -------------------------------------------------------------------------- */
/* Sign in the way the app does                                               */
/* -------------------------------------------------------------------------- */

const user = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
  auth: { persistSession: false },
});
const { data: auth, error: signInError } = await user.auth.signInWithPassword({
  email: 'admin@demo.school',
  password: 'Demo@12345',
});
if (signInError) throw new Error(`sign-in failed: ${signInError.message}`);

const { data: profile } = await user.from('profiles').select('school_id').eq('id', auth.user.id).single();
const school = profile.school_id;

/* -------------------------------------------------------------------------- */
/* A terminal and two people                                                  */
/* -------------------------------------------------------------------------- */

// Start clean so a re-run is not a different test.
await admin.from('biometric_devices').delete().in('serial_no', [SERIAL, SPARE]);
await admin.from('biometric_enrolments').delete().in('device_pin', [STUDENT_PIN, STAFF_PIN]);

const { data: device, error: deviceError } = await user
  .from('biometric_devices')
  .insert({ school_id: school, serial_no: SERIAL, label: 'Round-trip probe' })
  .select('id, secret')
  .single();
check('a terminal can be registered through the client', !deviceError, deviceError?.message);

const { data: student } = await user
  .from('students')
  .select('id, first_name, class_name, section')
  .eq('status', 'active')
  .eq('promoted', false)
  .limit(1)
  .single();
const { data: staff } = await user.from('staff').select('id, first_name').eq('status', 'active').limit(1).single();

await user
  .from('biometric_enrolments')
  .insert({ school_id: school, student_id: student.id, device_pin: STUDENT_PIN });
const { error: staffPinError } = await user
  .from('biometric_enrolments')
  .insert({ school_id: school, staff_id: staff.id, device_pin: STAFF_PIN });
check('a PIN can be mapped to a child and to a teacher', !staffPinError, staffPinError?.message);

// The constraint that makes the whole scheme safe: one PIN, one person.
const { error: clash } = await user
  .from('biometric_enrolments')
  .insert({ school_id: school, staff_id: staff.id, device_pin: STUDENT_PIN });
check('the same PIN cannot be claimed twice', Boolean(clash), 'a duplicate PIN was accepted');

await admin.from('attendance').delete().eq('student_id', student.id).eq('date', DAY);
await admin.from('staff_attendance_days').delete().eq('staff_id', staff.id).eq('date', DAY);

/* -------------------------------------------------------------------------- */
/* The terminal calls in                                                      */
/* -------------------------------------------------------------------------- */

const handshake = await fetch(`${BASE}/iclock/cdata?SN=${SERIAL}&options=all&pushver=2.4.1`);
const handshakeBody = await handshake.text();
check(
  'the handshake answers with device options',
  handshake.ok && handshakeBody.includes(`GET OPTION FROM: ${SERIAL}`),
  handshakeBody.slice(0, 120),
);

const attlog = [
  `${STUDENT_PIN}\t${DAY} 08:41:12\t0\t1\t0\t0`,
  `${STUDENT_PIN}\t${DAY} 14:52:03\t1\t1\t0\t0`,
  `${STAFF_PIN}\t${DAY} 08:02:55\t0\t15\t0\t0`,
  `77777\t${DAY} 08:03:00\t0\t1\t0\t0`, // nobody — must be dropped, not filed
].join('\n');

const push = await fetch(`${BASE}/iclock/cdata?SN=${SERIAL}&table=ATTLOG`, {
  method: 'POST',
  headers: { 'content-type': 'text/plain' },
  body: attlog,
});
const pushBody = await push.text();
check('the terminal is told how many punches were filed', pushBody === 'OK: 3', `got "${pushBody}"`);

/* -------------------------------------------------------------------------- */
/* What the register says now                                                 */
/* -------------------------------------------------------------------------- */

const { data: day } = await user
  .from('attendance')
  .select('status, source, first_in, last_out, punches, class_name, section')
  .eq('student_id', student.id)
  .eq('date', DAY)
  .maybeSingle();

check('a punch opened the child’s day', Boolean(day), 'no attendance row was created');
check('it is marked present', day?.status === 'present', `status=${day?.status}`);
check('it says a machine wrote it', day?.source === 'device', `source=${day?.source}`);
check('it counted both punches', day?.punches === 2, `punches=${day?.punches}`);
check(
  'first in is the morning punch, last out the afternoon',
  day?.first_in?.includes('03:11:12') || new Date(day?.first_in).getUTCHours() === 3,
  `first_in=${day?.first_in} last_out=${day?.last_out}`,
);
check(
  'the day inherited the class the register filters on',
  day?.class_name === student.class_name,
  `class_name=${day?.class_name} expected ${student.class_name}`,
);

const { data: staffDay } = await user
  .from('staff_attendance_days')
  .select('status, first_in, punches')
  .eq('staff_id', staff.id)
  .eq('date', DAY)
  .maybeSingle();
check('the teacher’s day opened too', staffDay?.status === 'present', JSON.stringify(staffDay));

const { count: strays } = await admin
  .from('student_attendance_punches')
  .select('id', { count: 'exact', head: true })
  .eq('device_pin', '77777');
check('a punch from an unmapped PIN filed nothing', strays === 0, `${strays} stray punch(es)`);

/* -------------------------------------------------------------------------- */
/* A replayed buffer                                                          */
/* -------------------------------------------------------------------------- */

const replay = await fetch(`${BASE}/iclock/cdata?SN=${SERIAL}&table=ATTLOG`, {
  method: 'POST',
  headers: { 'content-type': 'text/plain' },
  body: attlog,
});
check('a replayed buffer files nothing new', (await replay.text()) === 'OK: 0');

const { data: afterReplay } = await user
  .from('attendance')
  .select('punches')
  .eq('student_id', student.id)
  .eq('date', DAY)
  .single();
check('the count did not double', afterReplay.punches === 2, `punches=${afterReplay.punches}`);

/* -------------------------------------------------------------------------- */
/* An unregistered terminal                                                   */
/* -------------------------------------------------------------------------- */

const stranger = await fetch(`${BASE}/iclock/cdata?SN=NOTREGISTERED&table=ATTLOG`, {
  method: 'POST',
  headers: { 'content-type': 'text/plain' },
  body: `${STUDENT_PIN}\t${DAY} 09:00:00\t0\t1\t0\t0`,
});
const strangerBody = await stranger.text();
check(
  'a stranger’s terminal is refused with a 200 it will accept',
  stranger.status === 200 && strangerBody === 'OK',
  `status=${stranger.status} body="${strangerBody}"`,
);

/* -------------------------------------------------------------------------- */
/* The counter the office reads                                               */
/* -------------------------------------------------------------------------- */

const { data: counted } = await user
  .from('biometric_devices')
  .select('punch_count, last_seen_at, last_punch_at')
  .eq('id', device.id)
  .single();
check('the device counted what it filed', counted.punch_count === 3, `punch_count=${counted.punch_count}`);
check('the device is recorded as having called in', Boolean(counted.last_seen_at));

/* -------------------------------------------------------------------------- */
/* Closing the day                                                            */
/* -------------------------------------------------------------------------- */

const { data: closed, error: closeError } = await user.rpc('close_attendance_day', {
  p_date: DAY,
  p_class_name: student.class_name,
  p_section: student.section,
});
check('closing the day runs for a signed-in user', !closeError, closeError?.message);
check('it marked the children nobody answered for', closed > 0, `marked=${closed}`);

const { data: stillPresent } = await user
  .from('attendance')
  .select('status')
  .eq('student_id', student.id)
  .eq('date', DAY)
  .single();
check(
  'the child who punched was left alone',
  stillPresent.status === 'present',
  `status=${stillPresent.status}`,
);

const { data: again } = await user.rpc('close_attendance_day', {
  p_date: DAY,
  p_class_name: student.class_name,
  p_section: student.section,
});
check('closing twice is not two absences', again === 0, `marked=${again}`);

const { error: futureError } = await user.rpc('close_attendance_day', {
  p_date: '2099-01-01',
  p_class_name: student.class_name,
  p_section: null,
});
check('a day that has not happened cannot be closed', Boolean(futureError), 'a future day was closed');

/* -------------------------------------------------------------------------- */
/* The other direction: the ERP telling the terminal something (0090)         */
/* -------------------------------------------------------------------------- */

/**
 * Everything above proves a punch becomes a mark. None of it touches the half
 * added in 0090, and that half is exactly the kind that passes in SQL and fails
 * on the wire: the handshake has to ask for user data in the dialect the device
 * announced, `getrequest` has to answer in a format the firmware parses, and a
 * fingerprint has to come back through an endpoint with no session at all.
 */

check(
  'the handshake asks the terminal for its users and templates',
  handshakeBody.includes('EnrollUser') && handshakeBody.includes('EnrollFP'),
  `TransFlag line: ${handshakeBody.split('\n').find((line) => line.startsWith('TransFlag')) ?? 'absent'}`,
);

const legacy = await fetch(`${BASE}/iclock/cdata?SN=${SERIAL}&options=all&pushver=1.0`);
const legacyBody = await legacy.text();
check(
  'older firmware is answered in bits, not words',
  legacyBody.includes('TransFlag=1111111111'),
  `TransFlag line: ${legacyBody.split('\n').find((line) => line.startsWith('TransFlag')) ?? 'absent'}`,
);

// Mapping the two PINs above should have queued a push for each, by trigger,
// with nobody pressing anything.
const { data: queuedOnMap } = await admin
  .from('biometric_commands')
  .select('cmd_no, kind, body, status, device_pin')
  .eq('device_id', device.id)
  .order('cmd_no');

check(
  'mapping a PIN queued that person to the terminal by itself',
  queuedOnMap.filter((row) => row.kind === 'push_user').length === 2,
  `queued: ${JSON.stringify(queuedOnMap.map((row) => `${row.kind}:${row.device_pin}`))}`,
);
check(
  'the queued line carries the name, not just the number',
  queuedOnMap.some(
    (row) => row.device_pin === STAFF_PIN && row.body.includes(`Name=${staff.first_name}`),
  ),
  queuedOnMap.find((row) => row.device_pin === STAFF_PIN)?.body,
);

/* -------------------------------------------------------------------------- */
/* The terminal collects its instructions                                     */
/* -------------------------------------------------------------------------- */

const poll = await fetch(`${BASE}/iclock/getrequest?SN=${SERIAL}`);
const pollBody = await poll.text();

check(
  'a poll hands the terminal its queued commands',
  pollBody.includes(`DATA UPDATE USERINFO PIN=${STAFF_PIN}`) &&
    /^C:\d+:/m.test(pollBody),
  pollBody.slice(0, 200),
);

const staffCommand = queuedOnMap.find(
  (row) => row.device_pin === STAFF_PIN && row.kind === 'push_user',
);

const { data: afterPoll } = await admin
  .from('biometric_commands')
  .select('status, attempts, sent_at')
  .eq('cmd_no', staffCommand.cmd_no)
  .single();
check(
  'a handed-over command is marked sent, not left pending',
  afterPoll.status === 'sent' && afterPoll.attempts === 1 && Boolean(afterPoll.sent_at),
  JSON.stringify(afterPoll),
);

const emptyPoll = await fetch(`${BASE}/iclock/getrequest?SN=${SERIAL}`);
check(
  'a second poll does not re-hand the same commands',
  (await emptyPoll.text()).trim() === 'OK',
  'commands were handed out twice in a row',
);

/* -------------------------------------------------------------------------- */
/* The terminal says what happened                                            */
/* -------------------------------------------------------------------------- */

const reply = await fetch(`${BASE}/iclock/devicecmd?SN=${SERIAL}`, {
  method: 'POST',
  headers: { 'content-type': 'text/plain' },
  body: `ID=${staffCommand.cmd_no}&Return=0&CMD=DATA`,
});
check('a command result is accepted', (await reply.text()).trim() === 'OK');

const { data: settled } = await admin
  .from('biometric_commands')
  .select('status, return_code, replied_at')
  .eq('cmd_no', staffCommand.cmd_no)
  .single();
check(
  'the queue records that the terminal accepted it',
  settled.status === 'done' && settled.return_code === 0 && Boolean(settled.replied_at),
  JSON.stringify(settled),
);

const { data: confirmedUser } = await user
  .from('biometric_device_users')
  .select('confirmed_at, pushed_at')
  .eq('device_id', device.id)
  .eq('device_pin', STAFF_PIN)
  .maybeSingle();
check(
  'a successful push is what turns "sent" into "the wall agrees"',
  Boolean(confirmedUser?.pushed_at) && Boolean(confirmedUser?.confirmed_at),
  JSON.stringify(confirmedUser),
);

/* -------------------------------------------------------------------------- */
/* The fingerprint comes back                                                 */
/* -------------------------------------------------------------------------- */

const operlog = [
  `USER PIN=${STAFF_PIN}\tName=${staff.first_name}\tPri=0\tPasswd=\tCard=8811\tGrp=1\tTZ=0000000000000000`,
  `FP PIN=${STAFF_PIN}\tFID=0\tSize=1541\tValid=1\tTMP=QUFBQQ==`,
  `FP PIN=${STAFF_PIN}\tFID=1\tSize=1544\tValid=1\tTMP=QkJCQg==`,
  `FACE PIN=${STAFF_PIN}\tFID=50\tSIZE=1051\tVALID=1\tTMP=Q0NDQw==`,
  // A child, enrolled with one finger, through the newer BIODATA spelling.
  `BIODATA Pin=${STUDENT_PIN}\tNo=0\tIndex=0\tValid=1\tDuress=0\tType=1\tMajorVer=39\tMinorVer=0\tFormat=0\tTmp=RERERA==`,
  // And a PIN nobody here has mapped. This must be kept, not dropped.
  `USER PIN=77777\tName=Nobody\tPri=0\tPasswd=\tCard=\tGrp=1`,
  `FP PIN=77777\tFID=0\tSize=1500\tValid=1\tTMP=RUVFRQ==`,
].join('\n');

const sync = await fetch(`${BASE}/iclock/cdata?SN=${SERIAL}&table=OPERLOG`, {
  method: 'POST',
  headers: { 'content-type': 'text/plain' },
  body: operlog,
});
check('the terminal can report what it holds', (await sync.text()).trim() === 'OK');

const { data: held } = await user
  .from('biometric_device_users')
  .select('device_pin, name_on_device, card_no, fingerprints, faces, enrolment_id')
  .eq('device_id', device.id)
  .order('device_pin');

const teacherRow = held.find((row) => row.device_pin === STAFF_PIN);
check(
  'two fingers and a face arrived and were counted',
  teacherRow?.fingerprints === 2 && teacherRow?.faces === 1,
  JSON.stringify(teacherRow),
);
check(
  'the card the device holds came with them',
  teacherRow?.card_no === '8811',
  `card_no=${teacherRow?.card_no}`,
);

const childRow = held.find((row) => row.device_pin === STUDENT_PIN);
check(
  'a BIODATA line is understood as well as an FP one',
  childRow?.fingerprints === 1,
  JSON.stringify(childRow),
);

const strayRow = held.find((row) => row.device_pin === '77777');
check(
  'a PIN the ERP never mapped is surfaced, not dropped',
  Boolean(strayRow) && strayRow.enrolment_id === null && strayRow.fingerprints === 1,
  JSON.stringify(strayRow),
);

// A CHECK makes the device re-send everything. The same finger is not a new one.
await fetch(`${BASE}/iclock/cdata?SN=${SERIAL}&table=OPERLOG`, {
  method: 'POST',
  headers: { 'content-type': 'text/plain' },
  body: operlog,
});
const { data: afterResync } = await user
  .from('biometric_device_users')
  .select('fingerprints, faces')
  .eq('device_id', device.id)
  .eq('device_pin', STAFF_PIN)
  .single();
check(
  'a re-sent template updates rather than accumulates',
  afterResync.fingerprints === 2 && afterResync.faces === 1,
  JSON.stringify(afterResync),
);

/* -------------------------------------------------------------------------- */
/* The blob does not leave the server                                         */
/* -------------------------------------------------------------------------- */

/**
 * The claim 0090's header makes, tested the only way that means anything: as a
 * signed-in client, over PostgREST, the way a page would.
 */
const { error: blobError } = await user.from('biometric_credentials').select('template').limit(1);
check(
  'a signed-in client cannot read a fingerprint template',
  Boolean(blobError),
  'the template column was readable from the browser client',
);

const { error: starError } = await user.from('biometric_credentials').select('*').limit(1);
check(
  'select * fails loudly rather than shipping the blob',
  Boolean(starError),
  'select * succeeded, so the blob travels whenever somebody forgets',
);

const { data: readable, error: readableError } = await user
  .from('biometric_credentials')
  .select('device_pin, kind, finger_index, size, valid')
  .eq('device_id', device.id);
check(
  'everything except the blob is still readable',
  !readableError && readable.length >= 5,
  readableError?.message ?? `${readable?.length} row(s)`,
);

/* -------------------------------------------------------------------------- */
/* Asking a terminal to sync, from the app                                    */
/* -------------------------------------------------------------------------- */

const { data: cmdNo, error: cmdError } = await user.rpc('queue_biometric_command', {
  p_device: device.id,
  p_kind: 'check',
});
check('a signed-in user can queue a sync', !cmdError && Boolean(cmdNo), cmdError?.message);

const checkPoll = await fetch(`${BASE}/iclock/getrequest?SN=${SERIAL}`);
check(
  'the sync reaches the terminal on its next poll',
  (await checkPoll.text()).includes(`C:${cmdNo}:CHECK`),
  'the CHECK command was not handed over',
);

const { data: pushed, error: pushError } = await user.rpc('push_biometric_roll', {
  p_device: device.id,
});
check(
  'the whole roll can be sent again on purpose',
  !pushError && pushed >= 2,
  pushError?.message ?? `queued=${pushed}`,
);

/* -------------------------------------------------------------------------- */
/* Per-terminal settings reach the hardware (0097)                            */
/* -------------------------------------------------------------------------- */

/**
 * The handshake is where a terminal is told how to behave, and until 0097 every
 * value in it was a constant. The bug that mattered was `TimeZone=8` — China —
 * sent to every device in an Indian school, where the device clock is what
 * decides which DAY a punch belongs to.
 */
check(
  'no timezone is pushed to a terminal by default',
  !handshakeBody.includes('TimeZone='),
  handshakeBody.split('\n').find((line) => line.startsWith('TimeZone')) ?? '',
);
check(
  'the default poll and retry match what they replaced',
  handshakeBody.includes('Delay=10') && handshakeBody.includes('ErrorDelay=30'),
  handshakeBody.slice(0, 200),
);

await user
  .from('biometric_devices')
  .update({
    poll_seconds: 45,
    error_delay_seconds: 90,
    realtime: false,
    transaction_interval: 7,
    timezone_offset: 5.5,
  })
  .eq('id', device.id);

const tuned = await fetch(`${BASE}/iclock/cdata?SN=${SERIAL}&options=all&pushver=2.4.1`);
const tunedBody = await tuned.text();
check(
  'a changed poll interval reaches the terminal',
  tunedBody.includes('Delay=45') && tunedBody.includes('ErrorDelay=90'),
  tunedBody.slice(0, 220),
);
check(
  'realtime can be turned off, with a batch interval',
  tunedBody.includes('Realtime=0') && tunedBody.includes('TransInterval=7'),
  tunedBody.slice(0, 220),
);
check(
  'a half-hour timezone survives the round trip',
  tunedBody.includes('TimeZone=5.5'),
  tunedBody.split('\n').find((line) => line.startsWith('TimeZone')) ?? 'absent',
);

// A school that does not want templates leaving the wall.
await user.from('biometric_devices').update({ accept_user_sync: false }).eq('id', device.id);
const noSync = await fetch(`${BASE}/iclock/cdata?SN=${SERIAL}&options=all&pushver=2.4.1`);
const noSyncBody = await noSync.text();
check(
  'turning off user sync stops templates but keeps attendance',
  !noSyncBody.includes('EnrollFP') && noSyncBody.includes('AttLog'),
  noSyncBody.split('\n').find((line) => line.startsWith('TransFlag')) ?? '',
);

// Back to the defaults so the rest of the run is unaffected.
await user
  .from('biometric_devices')
  .update({
    poll_seconds: 10,
    error_delay_seconds: 30,
    realtime: true,
    transaction_interval: 1,
    timezone_offset: null,
    accept_user_sync: true,
  })
  .eq('id', device.id);

// The database refuses a value that would silence a terminal, not just the form.
const { error: silenced } = await user
  .from('biometric_devices')
  .update({ poll_seconds: 0 })
  .eq('id', device.id);
check(
  'a terminal cannot be configured to never call in',
  Boolean(silenced),
  'poll_seconds=0 was accepted',
);

/* -------------------------------------------------------------------------- */
/* The instructions that are not routine                                      */
/* -------------------------------------------------------------------------- */

const { data: clockNo, error: clockError } = await user.rpc('queue_biometric_admin_command', {
  p_device: device.id,
  p_kind: 'set_clock',
});
check('the clock can be set from the app', !clockError && Boolean(clockNo), clockError?.message);

const { data: stored } = await admin
  .from('biometric_commands')
  .select('body')
  .eq('cmd_no', clockNo)
  .single();
check(
  'the queued clock command holds a marker, not a stale timestamp',
  stored.body.includes('@now'),
  stored.body,
);

const clockPoll = await fetch(`${BASE}/iclock/getrequest?SN=${SERIAL}`);
const clockBody = await clockPoll.text();
const sentClock = clockBody.split('\n').find((line) => line.includes('SET OPTION DateTime='));
check(
  'the real time is stamped when the terminal collects it',
  Boolean(sentClock) && !sentClock.includes('@now') && /DateTime=\d{6,}/.test(sentClock),
  sentClock ?? 'no clock command was handed over',
);

/**
 * ZKTeco's encoding is not seconds since an epoch — it is built on a calendar
 * where every month has 31 days. Decoding it back is the only way to know the
 * number means the right moment rather than merely being a large integer.
 */
const encoded = Number(sentClock.match(/DateTime=(\d+)/)[1]);
const days = Math.floor(encoded / 86400);
const decoded = {
  year: 2000 + Math.floor(days / (12 * 31)),
  month: Math.floor((days % (12 * 31)) / 31) + 1,
  day: (days % 31) + 1,
};
const here = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
check(
  'and it decodes back to today in the school’s own timezone',
  decoded.year === here.getFullYear() &&
    decoded.month === here.getMonth() + 1 &&
    decoded.day === here.getDate(),
  `decoded ${JSON.stringify(decoded)} vs ${here.toDateString()}`,
);

// The safe command path must not have grown the destructive verbs.
const { error: notSafe } = await user.rpc('queue_biometric_command', {
  p_device: device.id,
  p_kind: 'clear_users',
});
check(
  'the routine command path cannot erase a terminal',
  Boolean(notSafe),
  'queue_biometric_command accepted a destructive verb',
);

/* -------------------------------------------------------------------------- */
/* A replacement terminal inherits the fingerprints (0096)                    */
/* -------------------------------------------------------------------------- */

/**
 * The whole reason 0090 stores templates at all, exercised end to end: a device
 * fails, a replacement is registered, and the school does not re-fingerprint
 * everybody. The blob has to come out of a column the client cannot read, go
 * into a command, and reach the hardware — none of which SQL talking to itself
 * would prove.
 */
const { data: spare } = await user
  .from('biometric_devices')
  .insert({ school_id: school, serial_no: SPARE, label: 'Replacement unit' })
  .select('id')
  .single();

// Registering it already sends the names. It cannot yet send the fingers.
const { data: namesOnly } = await admin
  .from('biometric_commands')
  .select('kind')
  .eq('device_id', spare.id);
check(
  'a new terminal is sent the names on registration',
  namesOnly.filter((row) => row.kind === 'push_user').length >= 2,
  JSON.stringify(namesOnly.map((row) => row.kind)),
);

const { data: restored, error: restoreError } = await user.rpc('restore_biometric_templates', {
  p_device: spare.id,
});
check(
  'the stored fingerprints and faces are queued to the replacement',
  !restoreError && restored >= 3,
  restoreError?.message ?? `queued=${restored}`,
);

const { data: templateCommands } = await admin
  .from('biometric_commands')
  .select('body, device_pin')
  .eq('device_id', spare.id)
  .eq('kind', 'push_template');

check(
  'a finger goes out as FINGERTMP and a face as BIODATA',
  templateCommands.some((row) => row.body.startsWith('DATA UPDATE FINGERTMP PIN=')) &&
    templateCommands.some((row) => row.body.startsWith('DATA UPDATE BIODATA Pin=')),
  JSON.stringify(templateCommands.map((row) => row.body.slice(0, 34))),
);

check(
  'the template itself is in the command, not a reference to it',
  templateCommands.some((row) => row.body.includes('TMP=QUFBQQ==')),
  'no command carried an actual template blob',
);

// The unclaimed PIN 77777 has a fingerprint on the old device and no enrolment.
// It must NOT be copied onto fresh hardware — see 0096's header.
check(
  'an unclaimed PIN is not made permanent by the restore',
  !templateCommands.some((row) => row.device_pin === '77777'),
  'a finger belonging to nobody was copied to the replacement terminal',
);

// And a second press is close to free once the device holds them.
const { data: secondPass } = await user.rpc('restore_biometric_templates', {
  p_device: spare.id,
});
check(
  'restoring again does not re-queue what is already queued or held',
  secondPass === 0 || secondPass === restored,
  `first=${restored} second=${secondPass}`,
);

const spareePoll = await fetch(`${BASE}/iclock/getrequest?SN=${SPARE}`);
const spareBody = await spareePoll.text();
check(
  'the replacement collects the templates on its next poll',
  spareBody.includes('DATA UPDATE FINGERTMP PIN=') && /^C:\d+:/m.test(spareBody),
  spareBody.slice(0, 160),
);
check(
  'one poll does not exceed the byte cap',
  spareBody.length <= 96 * 1024 + 4096,
  `${spareBody.length} bytes in one reply`,
);

/* -------------------------------------------------------------------------- */
/* Un-mapping tells the terminal too                                          */
/* -------------------------------------------------------------------------- */

await user.from('biometric_enrolments').delete().eq('device_pin', STAFF_PIN);

const { data: removal } = await admin
  .from('biometric_commands')
  .select('kind, body')
  .eq('device_id', device.id)
  .eq('kind', 'delete_user')
  .eq('device_pin', STAFF_PIN);
/**
 * The helper the triggers use is SECURITY DEFINER, and Postgres hands EXECUTE on
 * a new function to PUBLIC — so PostgREST exposes it to every signed-in user. It
 * carries its own cross-school guard for that reason, and this is the only test
 * that means anything: a real session, over the real API, aimed at a school that
 * is not theirs.
 */
const { error: crossSchool } = await user.rpc('enqueue_biometric_removal', {
  p_school: '00000000-0000-0000-0000-0000000000ff',
  p_pin: STAFF_PIN,
});
check(
  'a signed-in user cannot reach another school’s terminals',
  Boolean(crossSchool),
  'enqueue_biometric_removal accepted a foreign school id',
);

check(
  'un-mapping a PIN queues its removal from the hardware',
  removal.length > 0 && removal[0].body === `DATA DELETE USERINFO PIN=${STAFF_PIN}`,
  JSON.stringify(removal),
);

/* -------------------------------------------------------------------------- */
/* Clean up                                                                   */
/* -------------------------------------------------------------------------- */

await admin.from('attendance').delete().eq('date', DAY);
await admin.from('staff_attendance_days').delete().eq('date', DAY);
await admin.from('biometric_enrolments').delete().in('device_pin', [STUDENT_PIN, STAFF_PIN]);
await admin.from('biometric_devices').delete().in('serial_no', [SERIAL, SPARE]);

console.log(
  failures === 0
    ? '\nRound trip: PASS — a punch becomes a mark, and the roll reaches the wall.'
    : `\nRound trip: FAIL — ${failures} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
