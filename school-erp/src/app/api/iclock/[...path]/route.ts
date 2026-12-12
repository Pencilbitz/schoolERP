import { NextResponse, type NextRequest } from 'next/server';

import { createAdminClient } from '@/lib/supabase/server';
import type {
  BiometricCredentialRow,
  Database,
  StaffAttendancePunchRow,
} from '@/types/database';

/**
 * Where eSSL terminals report in.
 *
 * ── The protocol, and what it does not give us ─────────────────────────────
 * eSSL devices speak ZKTeco's push protocol. The terminal is given a server
 * address and it constructs the rest of the path itself:
 *
 *   GET  /iclock/cdata?SN=…&options=all&pushver=…   — handshake, asks for config
 *   POST /iclock/cdata?SN=…&table=ATTLOG            — pushes buffered punches
 *   POST /iclock/cdata?SN=…&table=OPERLOG           — pushes users and templates
 *   GET  /iclock/getrequest?SN=…                    — polls for commands
 *   POST /iclock/devicecmd?SN=…                     — reports a command's result
 *
 * Everything is plain text. There is no Authorization header, no body format
 * worth the name, and no way to make the device send a token — the firmware
 * simply does not have a field for one.
 *
 * ── So the serial is the identity, and PRE-REGISTRATION is the gate ────────
 * 0085 gave every device a generated secret on the assumption it could travel
 * in the URL. On eSSL firmware it usually cannot: the path is fixed and only
 * the host and port are configurable. That column is kept for the firmware
 * that does allow a path prefix, and checked when it is present — but it
 * cannot be the primary control, and pretending otherwise would be worse than
 * not having it.
 *
 * What actually protects this endpoint:
 *
 *   - A serial nobody has registered is refused. There is no auto-enrolment,
 *     so a stranger's terminal pointed at this URL files nothing.
 *   - A device can be deactivated in one click, and is refused from then on.
 *   - A PIN nobody has mapped to a person is dropped, counted, and reported —
 *     an unknown person cannot create a record by punching.
 *   - Every call updates `last_seen_at`, so a terminal that has gone quiet and
 *     one that has started shouting are both visible.
 *
 * That is the honest ceiling of a protocol with nowhere to put a credential.
 * The real deployment control is the network: these terminals belong on the
 * school's own LAN or a VPN, not on the public internet, and the device screen
 * says so.
 *
 * ── One terminal, two kinds of person ──────────────────────────────────────
 * Since 0086 a PIN may belong to a teacher or to a child, and the device has no
 * idea which — it sends a number. The enrolment row decides, and the punch goes
 * to `staff_attendance_punches` or `student_attendance_punches` accordingly.
 * The two tables are separate because their days are: a teacher's rolls into
 * `staff_attendance_days`, a child's into `attendance`, which every register
 * and percentage in the app already reads.
 *
 * ── Since 0090: the traffic runs both ways ─────────────────────────────────
 * `getrequest` used to answer `OK` to everything, which meant the ERP could
 * never tell a terminal anything. It now drains `biometric_commands`, so a
 * person mapped to a PIN in the office appears on the wall by themselves and
 * somebody can walk up and put a finger or a face against a name that is
 * already there.
 *
 * The return path is `OPERLOG`, and it only exists because the handshake now
 * asks for it. The old `TransFlag=1000000000` turned on attendance and nothing
 * else — every user record and every template the devices had was being offered
 * and declined. That single number is why none of this was visible before.
 *
 * ── Why nothing here 500s ──────────────────────────────────────────────────
 * A terminal that receives an error re-sends its whole buffer, forever, every
 * few seconds. Refusals answer 200 with a body the device treats as done,
 * because the alternative is a device stuck in a retry loop against a punch it
 * will never be allowed to file.
 */

function text(body: string) {
  return new NextResponse(body, { status: 200, headers: { 'content-type': 'text/plain' } });
}

/**
 * eSSL sends `OK` and expects it back; anything else is treated as a failure.
 *
 * A function, not a shared constant, and the difference is not stylistic. A
 * `Response` body is a stream that can be read once. Held at module scope in a
 * long-lived server it is returned to the first caller intact and to every
 * caller after that as an empty body — which this protocol reads as a failure,
 * so the terminal re-sends its entire buffer, every few seconds, forever.
 *
 * It presented as "the second unregistered device to call in is never told to
 * stop", which is the hardest kind of bug to see: the first request in a fresh
 * process always works.
 */
const ok = () => text('OK');

/**
 * eSSL's verify modes, in the school's words.
 *
 * The numbers are the device's; nobody reading a register should have to know
 * that 15 means the camera recognised a face.
 */
const VERIFY_MODE: Record<string, string> = {
  '0': 'password',
  '1': 'fingerprint',
  '2': 'card',
  '3': 'fingerprint',
  '4': 'card',
  '15': 'face',
  '16': 'face',
};

/**
 * eSSL's status column.
 *
 * A terminal configured for a single daily punch reports everything as 0, which
 * is why `unknown` exists and why the day is built from first and last rather
 * than by pairing ins to outs.
 */
const PUNCH_TYPE: Record<string, StaffAttendancePunchRow['punch_type']> = {
  '0': 'in',
  '1': 'out',
  '2': 'break_out',
  '3': 'break_in',
  '4': 'unknown',
  '5': 'unknown',
};

/**
 * ZKTeco's biometric type numbers, on `BIODATA` lines.
 *
 * `0` is mapped to a fingerprint rather than skipped: older eSSL firmware
 * writes it for ordinary fingerprint templates, and dropping those would mean a
 * device whose enrolments look empty for no visible reason. Anything not listed
 * is skipped instead of guessed — a face filed as a finger is worse than a
 * template the office is told did not parse.
 */
const BIO_TYPE: Record<string, BiometricCredentialRow['kind']> = {
  '0': 'fingerprint',
  '1': 'fingerprint',
  '2': 'face',
  '4': 'iris',
  '5': 'iris',
  '6': 'palm',
  '7': 'vein',
  '8': 'palm',
  '9': 'face',
};

/** How many queued commands a single poll may carry away. */
const COMMANDS_PER_POLL = 20;

/**
 * And how many bytes, which is the limit that actually binds.
 *
 * Most commands are one short line. A `push_template` from 0096 carries a
 * base64 fingerprint — a few kilobytes — and a face template can be ten times
 * that, so twenty of them in one reply is a response measured in megabytes,
 * aimed at a wall-mounted device with a small buffer and a short timeout.
 * Terminals handle that by dropping the whole reply, which is the worst
 * outcome: the queue never drains and nothing says why.
 *
 * So the batch stops at whichever limit is reached first. What is left is still
 * pending and goes out on the next poll, ten seconds later.
 */
const MAX_POLL_BYTES = 96 * 1024;

/**
 * How long a handed-out command may go unanswered before it is offered again.
 *
 * A terminal that is power-cycled mid-command loses it silently: there is no
 * NACK in this protocol, only the absence of a reply. Without a re-offer the
 * queue would show `sent` forever and the person would never reach the device.
 */
const REPLY_GRACE_MS = 5 * 60 * 1000;

/** After this many offers a command is called failed rather than retried forever. */
const MAX_ATTEMPTS = 5;

/* -------------------------------------------------------------------------- */
/* Who is calling                                                             */
/* -------------------------------------------------------------------------- */

async function resolveDevice(request: NextRequest) {
  const serial = request.nextUrl.searchParams.get('SN')?.trim();
  if (!serial) return { device: null as null, reason: 'no serial' };

  const supabase = createAdminClient();
  const { data } = await supabase
    .from('biometric_devices')
    .select(
      'id, school_id, serial_no, secret, is_active, punch_count, firmware, device_name, poll_seconds, error_delay_seconds, realtime, accept_user_sync, timezone_offset, transaction_interval',
    )
    .eq('serial_no', serial)
    .maybeSingle();

  if (!data) return { device: null, reason: `unregistered serial ${serial}` };
  if (!data.is_active) return { device: null, reason: `device ${serial} is switched off` };

  // Only where the firmware could carry it. Present and wrong is a refusal;
  // absent is the ordinary case on hardware that has nowhere to put it.
  const offered = request.nextUrl.searchParams.get('key');
  if (offered && offered !== data.secret) {
    return { device: null, reason: `device ${serial} sent the wrong key` };
  }

  /**
   * The terminal describes itself in its own query string, and this is the only
   * place it ever does. Recorded when offered rather than asked for later: a
   * school should not have to copy a firmware version off a device menu, and
   * `null` for a terminal that has never called in is the truthful answer.
   *
   * ── Why `pushver` is only a fallback ───────────────────────────────────────
   * It is the PROTOCOL version — `2.4.1` — not the firmware version, and the
   * two are not related. The device sends its real one as `FirmVer` on the
   * OPTIONS upload (`Ver 6.60 Aug 12 2024`), which is what an office would
   * recognise from the device's own About screen and what a vendor asks for.
   *
   * Written unconditionally, this would overwrite that with `2.4.1` on every
   * reconnect, so the column labelled "firmware" would show a protocol number
   * essentially always. So it fills the gap and never closes it: a terminal
   * that has said `FirmVer` keeps what it said.
   */
  const params = request.nextUrl.searchParams;
  const pushver = params.get('pushver');
  const deviceType = params.get('DeviceType') ?? params.get('devicetype');

  await supabase
    .from('biometric_devices')
    .update({
      last_seen_at: new Date().toISOString(),
      ...(pushver && !data.firmware ? { firmware: pushver } : {}),
      ...(deviceType && !data.device_name ? { device_name: deviceType } : {}),
    })
    .eq('id', data.id);

  return { device: data, reason: null };
}

/* -------------------------------------------------------------------------- */
/* Parsing what a terminal says                                               */
/* -------------------------------------------------------------------------- */

/**
 * `KEYWORD Key=value <TAB> Key=value …` into a keyword and a lookup.
 *
 * Lower-cased keys because the firmware is not consistent with itself: an `FP`
 * line says `Size` and `Valid`, the `FACE` line beside it says `SIZE` and
 * `VALID`, and `BIODATA` says `Pin` where everything else says `PIN`. Matching
 * case exactly would mean parsing three-quarters of a device's own output.
 *
 * Split on the FIRST `=` only — a base64 template ends in padding, and
 * splitting on every `=` truncates the template to nothing.
 */
function parseTagged(line: string): { keyword: string; fields: Map<string, string> } | null {
  const trimmed = line.trimEnd();
  if (!trimmed) return null;

  const space = trimmed.indexOf(' ');
  if (space < 0) return { keyword: trimmed.toUpperCase(), fields: new Map() };

  const keyword = trimmed.slice(0, space).toUpperCase();
  const fields = new Map<string, string>();

  for (const part of trimmed.slice(space + 1).split('\t')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    fields.set(part.slice(0, eq).trim().toLowerCase(), part.slice(eq + 1));
  }

  return { keyword, fields };
}

/* -------------------------------------------------------------------------- */
/* GET — the handshake, and the command queue                                 */
/* -------------------------------------------------------------------------- */

export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const endpoint = path.at(-1);
  const { device } = await resolveDevice(request);

  if (!device) return text('OK');

  if (endpoint === 'cdata') {
    /**
     * The handshake. The device reads these back as its operating settings.
     *
     * `Stamp=0` asks it to send everything it is holding rather than only what
     * is newer than a marker we would have to remember — the punch table's own
     * unique key makes a replay harmless, so re-sending is cheaper than
     * bookkeeping a watermark that can drift.
     *
     * `TransFlag` is the line that matters. It is a set of switches for what the
     * device may upload, and until 0090 it read `1000000000` — attendance on,
     * everything else off. Every user record and every fingerprint those
     * terminals held was being offered and declined, which is the whole reason
     * none of it was ever visible in the ERP.
     *
     * The two spellings are not interchangeable. Firmware advertising `pushver`
     * 2 or later parses the named list; older builds parse only the bit string
     * and would read the words as garbage and fall back to sending nothing —
     * the exact silent failure this is meant to end. So the device is answered
     * in the dialect it just announced.
     */
    const pushver = request.nextUrl.searchParams.get('pushver') ?? '';
    const modern = Number.parseInt(pushver, 10) >= 2;

    /**
     * `TransFlag`, in the dialect the device just announced — and only as wide
     * as the school has allowed.
     *
     * A terminal told not to sync users still reports attendance, because that
     * is the register and turning it off would be turning the feature off. What
     * it stops is the upload of user records and biometric templates, which is
     * a school saying fingerprint data should not leave the wall. There is no
     * middle setting here to get wrong: either the device is asked for
     * everything or it is asked for punches.
     */
    const transFlag = device.accept_user_sync
      ? modern
        ? 'TransFlag=TransData AttLog OpLog AttPhoto EnrollUser ChgUser EnrollFP ChgFP FACE UserPic'
        : 'TransFlag=1111111111'
      : modern
        ? 'TransFlag=TransData AttLog'
        : 'TransFlag=1000000000';

    return text(
      [
        `GET OPTION FROM: ${device.serial_no}`,
        'Stamp=0',
        'OpStamp=0',
        `ErrorDelay=${device.error_delay_seconds}`,
        `Delay=${device.poll_seconds}`,
        'TransTimes=00:00;12:00',
        `TransInterval=${device.transaction_interval}`,
        transFlag,
        `Realtime=${device.realtime ? 1 : 0}`,
        'Encrypt=0',
        // Without this the device never polls `getrequest` at all on some
        // builds, and the whole outbound half stays silent.
        'ServerVer=2.4.1',
        /**
         * Sent only when a school has explicitly set one.
         *
         * 0090 sent `TimeZone=8` to every terminal, which is China. The day a
         * punch belongs to is decided by the DEVICE clock, so firmware that
         * honoured that field would file an Indian school's whole afternoon
         * under the wrong date. There is no correct constant to send here —
         * India is +5.5 and much of this firmware takes whole hours only — so
         * the default is to say nothing and leave the terminal on what it was
         * set to at the wall.
         */
        ...(device.timezone_offset !== null ? [`TimeZone=${device.timezone_offset}`] : []),
      ].join('\n') + '\n',
    );
  }

  if (endpoint === 'getrequest') return handOutCommands(device.id);

  return text('OK');
}

/**
 * Hand the terminal its next instructions.
 *
 * ── Why stale commands are re-offered rather than trusted ──────────────────
 * There is no NACK in this protocol. A device power-cycled halfway through a
 * command does not say so; the command simply never gets a reply. Left alone it
 * would sit at `sent` forever and the person would never arrive on the wall. So
 * anything unanswered past the grace period goes back into the queue, and the
 * attempt counter is what stops that becoming a loop.
 *
 * ── Why a duplicate hand-out is acceptable ─────────────────────────────────
 * Selecting and then marking is two statements, so two polls arriving together
 * could carry the same command twice. In practice a terminal polls serially, and
 * every command here is idempotent by construction — `DATA UPDATE USERINFO`
 * writes the same user, `DATA DELETE USERINFO` removes an absent one without
 * complaint. Locking the queue to prevent a harmless repeat would cost more
 * than the repeat.
 */
/**
 * ZKTeco's clock format, and the one command whose body is finished here.
 *
 * The device does not take an ISO timestamp. It takes a single integer built on
 * a calendar where every month has 31 days — so the value is not seconds since
 * an epoch and cannot be produced by any date library; it has to be assembled.
 *
 * 0097 queues `set_clock` with `@now` in place of the number, and this is where
 * that is filled in. A time written when somebody pressed the button and
 * delivered when the terminal next polled would be wrong by exactly how long it
 * waited — which on a device that was unplugged is days, and the clock is what
 * decides which DAY a punch belongs to. An instruction whose entire content is
 * "now" can only be resolved at now.
 */
function zkDateTime(at: Date): number {
  // Read in the school's own zone: the platform's clock is local wall time, and
  // handing it UTC would move every register by five and a half hours.
  const local = new Date(at.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));

  return (
    ((local.getFullYear() - 2000) * 12 * 31 +
      local.getMonth() * 31 +
      (local.getDate() - 1)) *
      86400 +
    local.getHours() * 3600 +
    local.getMinutes() * 60 +
    local.getSeconds()
  );
}

/** Fills in the parts of a queued body that only mean anything at send time. */
function resolveBody(body: string): string {
  return body.includes('@now') ? body.replace('@now', String(zkDateTime(new Date()))) : body;
}

async function handOutCommands(deviceId: string) {
  const supabase = createAdminClient();
  const staleBefore = new Date(Date.now() - REPLY_GRACE_MS).toISOString();

  const { data: queued } = await supabase
    .from('biometric_commands')
    .select('id, cmd_no, body, attempts, status')
    .eq('device_id', deviceId)
    .lt('attempts', MAX_ATTEMPTS)
    .or(`status.eq.pending,and(status.eq.sent,sent_at.lt.${staleBefore})`)
    .order('cmd_no')
    .limit(COMMANDS_PER_POLL);

  // A command the device has ignored to the end of its rope is called failed
  // rather than retried silently, so the queue on screen says so.
  await supabase
    .from('biometric_commands')
    .update({ status: 'failed', reply: 'The platform never acknowledged this.' })
    .eq('device_id', deviceId)
    .eq('status', 'sent')
    .gte('attempts', MAX_ATTEMPTS)
    .lt('sent_at', staleBefore);

  if (!queued?.length) return text('OK');

  /**
   * Fill the reply up to the byte cap, and hand over only what actually went.
   *
   * Marking all twenty sent and then transmitting three would lose seventeen
   * commands to the reply grace period — they would sit at `sent` for five
   * minutes before anyone retried them, so a full restore would trickle out
   * over hours instead of minutes.
   */
  const batch: typeof queued = [];
  let bytes = 0;

  for (const command of queued) {
    const line = `C:${command.cmd_no}:${resolveBody(command.body)}\n`;
    // Always take the first, even if it is oversized on its own — otherwise a
    // single large face template would wedge the queue permanently.
    if (batch.length > 0 && bytes + line.length > MAX_POLL_BYTES) break;
    batch.push(command);
    bytes += line.length;
  }

  const sentAt = new Date().toISOString();
  await Promise.all(
    batch.map((command) =>
      supabase
        .from('biometric_commands')
        .update({ status: 'sent', sent_at: sentAt, attempts: command.attempts + 1 })
        .eq('id', command.id),
    ),
  );

  // `C:<id>:<body>`, one per line. The id is echoed back on `devicecmd` and is
  // the only thing a reply can be matched against.
  return text(
    batch.map((command) => `C:${command.cmd_no}:${resolveBody(command.body)}`).join('\n') + '\n',
  );
}

/* -------------------------------------------------------------------------- */
/* POST — punches, people, templates, and command results                     */
/* -------------------------------------------------------------------------- */

export async function POST(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const endpoint = path.at(-1);
  const table = request.nextUrl.searchParams.get('table')?.toUpperCase() ?? '';

  const { device, reason } = await resolveDevice(request);
  if (!device) {
    console.warn('[iclock] refused:', reason);
    return ok();
  }

  if (endpoint === 'devicecmd') return recordCommandReply(device, await request.text());

  if (endpoint !== 'cdata') return ok();

  const body = await request.text();

  if (table === 'OPERLOG') return absorbOperlog(device, body);
  if (table === 'OPTIONS') return absorbDeviceOptions(device, body);

  // Anything else — attendance photos, door logs — is acknowledged and dropped.
  // Storing every event to look thorough would fill a table nobody reads.
  if (table && table !== 'ATTLOG') return ok();

  return absorbAttlog(device, body);
}

type Device = { id: string; school_id: string; serial_no: string; punch_count: number };

/* -------------------------------------------------------------------------- */
/* Punches                                                                    */
/* -------------------------------------------------------------------------- */

async function absorbAttlog(device: Device, body: string) {
  const supabase = createAdminClient();

  const { data: enrolments } = await supabase
    .from('biometric_enrolments')
    .select('device_pin, staff_id, student_id')
    .eq('school_id', device.school_id);

  /**
   * PIN → who it is. `unique (school_id, device_pin)` and 0086's exactly-one
   * check together mean a number resolves to one person on one side, so there
   * is no precedence rule to get wrong here.
   */
  const byPin = new Map((enrolments ?? []).map((row) => [row.device_pin, row] as const));

  let filed = 0;
  let unknown = 0;
  const receivedAt = Date.now();

  /**
   * One punch per line, tab-separated:
   *   PIN <TAB> yyyy-MM-dd HH:mm:ss <TAB> status <TAB> verify <TAB> …
   *
   * Parsed defensively rather than trustingly. This is input from a box on a
   * wall that may be a decade old, running firmware nobody here has seen, and a
   * line it cannot parse should cost that line — not the ninety-nine around it.
   */
  for (const line of body.split(/\r?\n/)) {
    const parts = line.split('\t');
    if (parts.length < 2) continue;

    const [pin, stamp, status, verify] = parts.map((part) => part.trim());
    const who = byPin.get(pin);
    if (!who) {
      unknown += 1;
      continue;
    }

    // The device sends local time with no offset. It is a school in one place,
    // so it is read as that place rather than as UTC — which would file every
    // morning punch as the previous evening.
    const punchedAt = new Date(`${stamp.replace(' ', 'T')}+05:30`);
    if (Number.isNaN(punchedAt.getTime())) continue;

    // Everything but who it is about is identical, which is why the two tables
    // are shaped alike — the difference belongs in one place, not two branches.
    const punch = {
      school_id: device.school_id,
      punched_at: punchedAt.toISOString(),
      clock_skew_seconds: Math.round((receivedAt - punchedAt.getTime()) / 1000),
      punch_type: PUNCH_TYPE[status] ?? 'unknown',
      verify_mode: VERIFY_MODE[verify] ?? null,
      device_id: device.id,
      device_serial: device.serial_no,
      device_pin: pin,
      source: 'device' as const,
    };

    const { error } = who.staff_id
      ? await supabase.from('staff_attendance_punches').insert({ ...punch, staff_id: who.staff_id })
      : await supabase
          .from('student_attendance_punches')
          .insert({ ...punch, student_id: who.student_id! });

    // A duplicate is the expected case, not an error: a terminal re-sends its
    // whole buffer after any network drop, and the unique key is what makes
    // that safe. Anything else is worth a line in the server log.
    if (!error) filed += 1;
    else if (error.code !== '23505') console.error('[iclock] punch rejected:', error.message);
  }

  if (filed > 0) {
    await supabase
      .from('biometric_devices')
      .update({
        last_punch_at: new Date().toISOString(),
        // Read back on the device screen as "how much has this terminal ever
        // sent" — the number that tells a quiet device from a new one.
        punch_count: device.punch_count + filed,
      })
      .eq('id', device.id);
  }

  if (unknown > 0) {
    console.warn(`[iclock] ${device.serial_no}: ${unknown} punch(es) from unmapped PINs`);
  }

  // The device counts this against what it sent and clears its buffer.
  return text(`OK: ${filed}`);
}

/* -------------------------------------------------------------------------- */
/* People and templates coming back                                           */
/* -------------------------------------------------------------------------- */

/**
 * `OPERLOG` — everything the terminal knows about who is enrolled on it.
 *
 * This is the half that never existed before 0090, and it arrives unasked once
 * the handshake stops declining it. Three kinds of line matter:
 *
 *   USER PIN=1     Name=…  Pri=…  Card=…      — the person, as the device holds them
 *   FP   PIN=1     FID=0   Size=…  Valid=1  TMP=…   — a finger
 *   FACE PIN=1     FID=50  SIZE=…  VALID=1  TMP=…   — a face
 *   BIODATA Pin=1  No=0    Type=2  Valid=1  Tmp=…   — either, on newer firmware
 *
 * ── Why a PIN with no mapping is kept, not dropped ─────────────────────────
 * An attendance punch from an unmapped PIN is dropped, because filing it would
 * invent a record about a person nobody can name. A template from an unmapped
 * PIN is the opposite: it is evidence about the DEVICE, not a claim about a
 * person. Somebody enrolled a finger on the keypad and never told the office,
 * or a finger that opens the gate belongs to nobody at all. Dropping it would
 * hide the one thing worth seeing.
 *
 * ── Why the write is per-line and forgiving ────────────────────────────────
 * Same reason the punch parser is. This is a decade-old box running firmware
 * nobody here has read, and a line it cannot parse should cost that line rather
 * than the four hundred around it.
 */
async function absorbOperlog(device: Device, body: string) {
  const supabase = createAdminClient();

  const { data: enrolments } = await supabase
    .from('biometric_enrolments')
    .select('id, device_pin')
    .eq('school_id', device.school_id);

  const enrolmentByPin = new Map((enrolments ?? []).map((row) => [row.device_pin, row.id] as const));
  const now = new Date().toISOString();

  const people: Database['public']['Tables']['biometric_device_users']['Insert'][] = [];
  const templates: Database['public']['Tables']['biometric_credentials']['Insert'][] = [];
  let skipped = 0;

  const template = (
    pin: string,
    kind: BiometricCredentialRow['kind'],
    index: string | undefined,
    blob: string | undefined,
    size: string | undefined,
    valid: string | undefined,
    version: string | undefined,
  ): Database['public']['Tables']['biometric_credentials']['Insert'] => ({
    school_id: device.school_id,
    device_id: device.id,
    device_pin: pin,
    kind,
    finger_index: Number.parseInt(index ?? '0', 10) || 0,
    template: blob ?? null,
    size: size ? Number.parseInt(size, 10) || null : null,
    // Absent means valid. eSSL only writes `Valid=0` for a template it has
    // marked bad, so defaulting to false would show every enrolment as broken
    // on the firmware that omits the field entirely.
    valid: valid === undefined ? true : valid !== '0',
    version: version ?? null,
    captured_at: now,
  });

  for (const line of body.split(/\r?\n/)) {
    const parsed = parseTagged(line);
    if (!parsed) continue;
    const { keyword, fields } = parsed;

    const pin = (fields.get('pin') ?? '').trim();
    if (!pin) continue;

    if (keyword === 'USER') {
      people.push({
        school_id: device.school_id,
        device_id: device.id,
        device_pin: pin,
        enrolment_id: enrolmentByPin.get(pin) ?? null,
        // The device's own spelling. Not always what was sent — a long name
        // comes back cut, and a card added on the keypad appears from nowhere.
        name_on_device: fields.get('name')?.trim() || null,
        privilege: Number.parseInt(fields.get('pri') ?? '', 10) || 0,
        card_no: fields.get('card')?.trim() || null,
        has_password: Boolean(fields.get('passwd')?.trim()),
        confirmed_at: now,
      });
      continue;
    }

    if (keyword === 'FP') {
      templates.push(
        template(
          pin,
          'fingerprint',
          fields.get('fid'),
          fields.get('tmp'),
          fields.get('size'),
          fields.get('valid'),
          fields.get('majorver'),
        ),
      );
      continue;
    }

    if (keyword === 'FACE') {
      templates.push(
        template(
          pin,
          'face',
          fields.get('fid'),
          fields.get('tmp'),
          fields.get('size'),
          fields.get('valid'),
          fields.get('majorver'),
        ),
      );
      continue;
    }

    if (keyword === 'BIODATA') {
      const kind = BIO_TYPE[(fields.get('type') ?? '').trim()];
      // Not guessed. A face filed as a finger would be a template that can
      // never match anything, reported as a successful enrolment.
      if (!kind) {
        skipped += 1;
        continue;
      }
      templates.push(
        template(
          pin,
          kind,
          fields.get('no') ?? fields.get('index'),
          fields.get('tmp'),
          fields.get('size'),
          fields.get('valid'),
          fields.get('majorver'),
        ),
      );
      continue;
    }

    if (keyword === 'USERPIC') {
      templates.push(
        template(pin, 'photo', '0', fields.get('content'), fields.get('size'), '1', undefined),
      );
    }
  }

  /**
   * People first, then templates.
   *
   * The order is load-bearing. `roll_biometric_credentials` creates a
   * `biometric_device_users` row for a PIN it has not seen, so templates
   * arriving first would produce a row with no name on it — which the USER line
   * in the same batch would then fill in. Doing it this way round means the
   * office never sees a nameless row flicker past for people it does know.
   */
  if (people.length) {
    const { error } = await supabase
      .from('biometric_device_users')
      .upsert(people, { onConflict: 'device_id,device_pin' });
    if (error) console.error('[iclock] user records rejected:', error.message);
  }

  if (templates.length) {
    // A CHECK re-sends the whole store, so the same finger arriving again is an
    // update. Without the conflict target this would be a unique violation on
    // every sync after the first.
    const { error } = await supabase
      .from('biometric_credentials')
      .upsert(templates, { onConflict: 'device_id,device_pin,kind,finger_index' });
    if (error) console.error('[iclock] templates rejected:', error.message);
  }

  await supabase
    .from('biometric_devices')
    .update({ last_sync_at: now })
    .eq('id', device.id);

  if (skipped > 0) {
    console.warn(`[iclock] ${device.serial_no}: ${skipped} template(s) of an unrecognised type`);
  }

  return text('OK');
}

/**
 * The terminal describing itself.
 *
 * Sent as its own option dump on some firmware, never on others, which is why
 * nothing here is required and every field is written only when present. A
 * school that sees blanks is looking at a device that does not report them —
 * better than a zero that reads as "this platform holds no fingerprints".
 */
async function absorbDeviceOptions(device: Device, body: string) {
  const supabase = createAdminClient();

  const fields = new Map<string, string>();
  for (const line of body.split(/[\r\n]+/)) {
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    fields.set(line.slice(0, eq).trim().toLowerCase(), line.slice(eq + 1).trim());
  }

  const number = (key: string) => {
    const raw = fields.get(key);
    if (raw === undefined) return undefined;
    const value = Number.parseInt(raw, 10);
    return Number.isNaN(value) ? undefined : value;
  };

  const update: Database['public']['Tables']['biometric_devices']['Update'] = {
    last_sync_at: new Date().toISOString(),
  };
  const name = fields.get('~devicename') ?? fields.get('devicename');
  const firmware = fields.get('firmver') ?? fields.get('fwversion');
  const users = number('usercount');
  const fingerprints = number('fpcount');
  const faces = number('facecount');

  if (name) update.device_name = name;
  if (firmware) update.firmware = firmware;
  if (users !== undefined) update.user_count = users;
  if (fingerprints !== undefined) update.fingerprint_count = fingerprints;
  if (faces !== undefined) update.face_count = faces;

  await supabase.from('biometric_devices').update(update).eq('id', device.id);
  return text('OK');
}

/* -------------------------------------------------------------------------- */
/* What happened to a command                                                 */
/* -------------------------------------------------------------------------- */

/**
 * `ID=12&Return=0&CMD=DATA`, one per line.
 *
 * ── Why a reply confirms the person, not just the command ──────────────────
 * A `push_user` that comes back `Return=0` is the terminal saying it now holds
 * that user. That is the only moment the ERP can honestly set `confirmed_at`,
 * and it is what turns "we sent this" into "the wall agrees" without anybody
 * walking over to check.
 *
 * ── Why a non-zero return is recorded rather than translated ───────────────
 * The numbers mean different things on different firmware. Storing eSSL's own
 * code and showing it as-is means an office reading a support forum sees the
 * same number the forum is talking about; a confident mistranslation would send
 * them looking for the wrong fault.
 */
async function recordCommandReply(device: Device, body: string) {
  const supabase = createAdminClient();
  const now = new Date().toISOString();

  for (const line of body.split(/[\r\n]+/)) {
    if (!line.trim()) continue;

    const params = new URLSearchParams(line.trim());
    const id = Number.parseInt(params.get('ID') ?? '', 10);
    if (Number.isNaN(id)) continue;

    const returned = Number.parseInt(params.get('Return') ?? '0', 10);
    const succeeded = !Number.isNaN(returned) && returned >= 0;

    const { data: command } = await supabase
      .from('biometric_commands')
      .update({
        status: succeeded ? 'done' : 'failed',
        return_code: Number.isNaN(returned) ? null : returned,
        replied_at: now,
        reply: line.trim().slice(0, 500),
      })
      .eq('cmd_no', id)
      .eq('device_id', device.id)
      .select('kind, device_pin')
      .maybeSingle();

    // The terminal has accepted the person. Everything else it reports about
    // them — names, fingers, faces — comes back over OPERLOG on its own.
    if (command && succeeded && command.kind === 'push_user' && command.device_pin) {
      await supabase
        .from('biometric_device_users')
        .update({ confirmed_at: now })
        .eq('device_id', device.id)
        .eq('device_pin', command.device_pin);
    }
  }

  return text('OK');
}
