import 'server-only';

import { headers } from 'next/headers';

import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import { TENANT_DOMAIN } from '@/lib/tenant-host';
import type { BiometricDeviceRow } from '@/types/database';

/**
 * The terminal registry, read for the screen that manages it.
 *
 * ── Why the enrolment list is one query and not one per device ─────────────
 * A PIN is enrolled on a *school*, not on a device: `biometric_enrolments` is
 * keyed `(school_id, device_pin)` precisely because the same person is usually
 * enrolled on every terminal in the building under the same number. A per-
 * device list would therefore be the same list, repeated, with no way to tell
 * which copy to edit.
 *
 * What IS per-device is whether the hardware actually has them, which is a
 * different question and lives in `biometric_device_users` (0090). One row per
 * person tells you who should be on the wall; that table tells you who is.
 */

/**
 * How long a terminal may go without a word before it stops counting as live.
 *
 * The handshake tells the device `Delay=10`, so a healthy one calls `getrequest`
 * roughly every ten seconds. Five minutes is therefore many missed polls, not a
 * slow network — while still being forgiving enough that a school on a flaky
 * broadband line does not watch the badge flicker all morning.
 */
const ONLINE_WINDOW_MS = 5 * 60 * 1000;

/** Past this, it is not "quiet", it is switched off at the wall. */
const IDLE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The window the uptime bar covers, and one block of it. */
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Four states, not a boolean.
 *
 *   off     — somebody switched it off here. Nothing it sends is accepted.
 *   online  — it has spoken within the poll window. Commands will land now.
 *   idle    — it is reachable but has missed enough polls to be worth a look.
 *   silent  — a day or more, or it has never called in at all.
 *
 * `idle` and `silent` are separated because they mean different things to the
 * person reading the screen: one is "check the wifi", the other is "walk over
 * and look at it". Collapsing them into "not connected" throws that away, and
 * collapsing everything into a green dot is how a school discovers in March
 * that a terminal stopped recording in November.
 */
export type DeviceState = 'off' | 'online' | 'idle' | 'silent';

/**
 * One stretch of a terminal being online (0266).
 *
 * `endedAt` null means it is still up. When it is set, it is the LAST heartbeat
 * before the silence rather than the moment anybody noticed — these devices
 * cannot say goodbye, so that timestamp is the honest end of the stretch.
 */
export interface ConnectionSession {
  id: string;
  onlineAt: string;
  /** Still-alive-as-of while open; equals `endedAt` once closed. */
  lastSeenAt: string;
  endedAt: string | null;
  endedBy: 'silence' | 'switched_off' | null;
  /** Seconds. Computed here so the browser is not doing date arithmetic per row. */
  seconds: number;
}

/** `secret` is deliberately absent — see `loadDevices`. */
export interface DeviceSummary extends Omit<BiometricDeviceRow, 'secret'> {
  /** Null until it has ever called in — a terminal nobody has plugged in yet. */
  lastSeenAt: string | null;
  state: DeviceState;

  /* -- How it has been behaving (0266) ------------------------------------ */

  /**
   * When the CURRENT stretch of being online began. Null when it is down.
   *
   * Not the same as `lastSeenAt`, and the difference is the point: one says
   * "it spoke a moment ago", this one says "and it has been up since Tuesday".
   * A terminal that reconnects every four minutes has a healthy `lastSeenAt`
   * and a start time that keeps resetting, which is a fault you cannot see any
   * other way.
   */
  onlineSince: string | null;
  /** When it was last up, for a terminal that is currently down. */
  offlineSince: string | null;

  /** Newest first, capped — enough to see a pattern, not a log file. */
  sessions: ConnectionSession[];

  /** Seconds online out of the last 24 hours, and how many times it dropped. */
  uptimeSeconds: number;
  dropouts: number;
  /**
   * Twenty-four blocks, one per hour, oldest first: the fraction of that hour
   * the terminal was online. Computed on the server because it is the same
   * arithmetic for every viewer and there is no reason to ship the sessions to
   * a browser to redo it.
   */
  hours: number[];

  /** Instructions queued or handed over but not yet answered for. */
  queued: number;
  /** Instructions the terminal refused, or never acknowledged in five tries. */
  failed: number;

  /** People this ERP believes the terminal is holding. */
  peopleOnDevice: number;
  /** Of those, how many have at least one finger or face actually registered. */
  peopleWithBiometrics: number;
  fingerprints: number;
  faces: number;
  /**
   * PINs the device reports that map to nobody here — enrolled on the keypad
   * and never written down, or a finger that opens the gate for no one.
   */
  unclaimed: number;
}

/** What one terminal holds for one person. */
export interface EnrolmentDeviceState {
  deviceId: string;
  label: string;
  /** When we sent them, and when the terminal confirmed holding them. */
  pushedAt: string | null;
  confirmedAt: string | null;
  fingerprints: number;
  faces: number;
  palms: number;
  photos: number;
  cardNo: string | null;
}

export interface EnrolmentRow {
  id: string;
  devicePin: string;
  subject: 'staff' | 'student';
  personId: string;
  name: string;
  /** Employee number for staff, admission number for a child. */
  reference: string | null;
  /** Class and section, for a child. Department, for a teacher. */
  context: string | null;

  /** Where this person stands on each terminal. Empty until the first push. */
  devices: EnrolmentDeviceState[];
  /** Terminals that have confirmed holding them. */
  confirmedOn: number;
  /**
   * Fingers and faces registered, taken as the MAXIMUM across terminals rather
   * than the sum. Somebody enrolled with two fingers on three devices has two
   * fingers, not six — the same person is on each platform, and adding them up
   * would report an enrolment nobody has.
   */
  fingerprints: number;
  faces: number;
  /**
   * Fingers this person holds beyond what the school allows them (0265).
   *
   * Zero for almost everybody. It is not derived in the browser because the
   * limit lives in the school's settings and the count lives on the hardware,
   * and a screen that had to fetch both to decide whether to draw a warning
   * would draw it a render late.
   */
  surplusFingers: number;
  /** Instructions about this person still waiting on a terminal. */
  queued: number;
}

/**
 * One PIN, on one terminal, as the hardware reports it.
 *
 * Read for its own screen rather than folded into the enrolment list, because
 * the interesting rows here are precisely the ones with no enrolment behind
 * them — and a list keyed on enrolments can never show those.
 */
export interface DeviceUserRow {
  id: string;
  deviceId: string;
  deviceLabel: string;
  devicePin: string;
  /** The device's own spelling, which is not always what was sent. */
  nameOnDevice: string | null;
  /** Null for a PIN this ERP has never mapped. That is the row worth reading. */
  person: { name: string; subject: 'staff' | 'student'; reference: string | null } | null;
  fingerprints: number;
  faces: number;
  palms: number;
  photos: number;
  cardNo: string | null;
  hasPassword: boolean;
  pushedAt: string | null;
  confirmedAt: string | null;
}

export interface EnrolmentCandidate {
  id: string;
  name: string;
  reference: string | null;
  context: string | null;
}

/** One staff group, offered as a target for the standing sync rule. */
export interface SyncGroup {
  id: string;
  name: string;
  description: string | null;
  /** Active members. An empty group is offerable but says so on the screen. */
  members: number;
}

/**
 * The standing rule, and how far the terminals have got with it.
 *
 * `covered` / `enrolled` / `missing` are the three numbers the screen is built
 * around, and they are counted here rather than in the browser because the
 * answer decides which of three different panels renders. `missing` is the one
 * that matters: people the rule says belong on the wall who are not on it yet.
 */
export interface SyncPlan {
  /** Null when the school has never configured this — see 0264. */
  configured: boolean;
  groupId: string | null;
  groupName: string | null;
  autoEnrol: boolean;
  revokeOnExit: boolean;
  pinStart: number;
  /** Fingers one person may hold. One, unless the school widened it (0265). */
  fingerprintLimit: number;
  enforceFingerprintLimit: boolean;
  lastSyncAt: string | null;

  groups: SyncGroup[];

  /** Active staff the rule covers. */
  covered: number;
  /** Of those, how many already hold a PIN. */
  enrolled: number;
  /** Of those, how many do not — the number the button acts on. */
  missing: number;
  /** Active staff outside the rule, so a school can see what it excluded. */
  outside: number;
  /**
   * People with a PIN who have registered no finger and no face on any
   * terminal. The last step is the one nobody can do from a screen, so the
   * count of people still owing it is kept in front of the office.
   */
  awaitingBiometrics: number;
  /**
   * People holding more fingers than the limit allows, and how many fingers
   * would come off if somebody pressed the button.
   *
   * Both, because they are different sentences: "four people are over the
   * limit" is who to talk to, "seven fingers would be removed" is what the
   * button does. One number in place of the two reads as whichever the person
   * assumed it was.
   */
  overLimit: number;
  surplusFingers: number;
  /**
   * People with a face registered on a terminal — which is NOT the phone-based
   * face attendance of 0174. Counted here because the office asks "who can be
   * recognised at the door", and a finger and a face are both answers to it.
   */
  withFace: number;
  withFinger: number;
}

/**
 * The URL a school types into the terminal.
 *
 * eSSL firmware asks for a host and a port and builds `/iclock/...` itself, so
 * this is deliberately shown as the origin plus the path the device will append
 * — a school that pastes the whole thing into the host field gets a terminal
 * that never connects, and the screen has to be able to say which part goes
 * where.
 *
 * ── Why the bare apex is never offered ─────────────────────────────────────
 * `https://schoolradar.in/iclock/cdata` answers **308**, to `www.` — the
 * apex→www canonicalisation the marketing site needs (see `lib/seo.ts`). A
 * browser follows that and never notices. eSSL firmware does not follow
 * redirects, and it has no way to report one: the terminal sits there looking
 * configured and files nothing, which is the single hardest failure on this
 * screen to diagnose because every value on the device menu LOOKS right.
 *
 * In practice the admin reading this page has already been bounced to `www.`
 * by the same redirect, so `x-forwarded-host` rarely carries the apex. This is
 * here for the cases where it can — a preview deploy, a proxy that rewrites the
 * header, or the canonicalisation being changed later — so that the address
 * this screen PRINTS is always one that answered.
 *
 * Not a fix for somebody typing `schoolradar.in` from memory. Nothing in code
 * can be; that is what the warning beside the field is for.
 */
export async function ingestOrigin(): Promise<string> {
  const list = await headers();
  const raw = list.get('x-forwarded-host') ?? list.get('host') ?? 'localhost:3000';
  const proto = list.get('x-forwarded-proto') ?? (raw.startsWith('localhost') ? 'http' : 'https');

  // Compared without the port so `schoolradar.in:3000` is caught too.
  const host = raw.split(':')[0].toLowerCase() === TENANT_DOMAIN.toLowerCase()
    ? `www.${raw}`
    : raw;

  return `${proto}://${host}`;
}

/**
 * The terminals, with what is queued for them and what they are holding.
 *
 * ── Why the columns are named ──────────────────────────────────────────────
 * `select('*')` here would ship `secret` into the page payload on every render.
 * Nothing displays it, which is exactly the problem: it would travel unnoticed,
 * and the type beside it in `database.ts` claims it never reaches the browser.
 * Naming the columns is what makes that claim true.
 *
 * ── Why the counts are computed here and not read off the device ───────────
 * `user_count` and friends are what the terminal SAYS it holds, filled in from
 * its own INFO reply. The numbers below are what this ERP has actually received
 * and can show you the rows for. They are different questions and a school
 * needs both: when they disagree, a sync did not finish.
 */
export async function loadDevices(): Promise<DeviceSummary[]> {
  await requirePage('attendance');
  const supabase = await createClient();

  const [{ data: devices }, { data: commands }, { data: onDevices }, { data: connections }] =
    await Promise.all([
    /**
     * Named columns, not `*`, and `secret` is not among them — see the note
     * above. Written as one literal because supabase-js reads the select string
     * at the type level: build it by concatenation and every field below
     * degrades to `unknown`.
     */
    supabase
      .from('biometric_devices')
      .select(
        'id, school_id, serial_no, label, is_active, last_seen_at, last_punch_at, punch_count, device_name, firmware, user_count, fingerprint_count, face_count, last_sync_at, poll_seconds, error_delay_seconds, realtime, accept_user_sync, timezone_offset, transaction_interval, created_at, updated_at',
      )
      .order('label'),
    // Only the unresolved ones. `done` accumulates forever and counting it would
    // mean reading the entire history of every terminal to render a card.
    supabase
      .from('biometric_commands')
      .select('device_id, status')
      .in('status', ['pending', 'sent', 'failed']),
    supabase
      .from('biometric_device_users')
      .select('device_id, enrolment_id, fingerprints, faces'),
    /**
     * The last day of connection history, plus whatever stretch is still open.
     *
     * Bounded by `online_at` rather than unbounded, because this table grows a
     * row per outage forever and a settings screen must not read a year of them
     * to draw one bar. The `or` keeps a session that began before the window
     * and has not ended — a terminal up for a fortnight has exactly one row,
     * and it is the one that matters most.
     */
    supabase
      .from('biometric_device_connections')
      .select('id, device_id, online_at, last_seen_at, offline_at, ended_by')
      .or(`online_at.gte.${new Date(Date.now() - DAY_MS).toISOString()},offline_at.is.null`)
      .order('online_at', { ascending: false }),
  ]);

  const now = Date.now();
  const windowStart = now - DAY_MS;

  return (devices ?? []).map((device) => {
    const mine = (onDevices ?? []).filter((row) => row.device_id === device.id);
    const queue = (commands ?? []).filter((row) => row.device_id === device.id);
    const seen = device.last_seen_at ? new Date(device.last_seen_at).getTime() : null;

    const state: DeviceState = !device.is_active
      ? 'off'
      : seen === null || now - seen > IDLE_WINDOW_MS
        ? 'silent'
        : now - seen > ONLINE_WINDOW_MS
          ? 'idle'
          : 'online';

    /**
     * The stretches this terminal spent online, newest first.
     *
     * An open session is read as running up to NOW rather than to its last
     * heartbeat, which is the difference between "up for four hours" and "up
     * for four hours as of ten seconds ago" — the second is technically more
     * precise and reads as a stopwatch that has stopped.
     */
    const mySessions = (connections ?? [])
      .filter((row) => row.device_id === device.id)
      .map<ConnectionSession>((row) => {
        const from = new Date(row.online_at).getTime();
        const to = row.offline_at ? new Date(row.offline_at).getTime() : now;
        return {
          id: row.id,
          onlineAt: row.online_at,
          lastSeenAt: row.last_seen_at,
          endedAt: row.offline_at,
          endedBy: row.ended_by,
          seconds: Math.max(0, Math.round((to - from) / 1000)),
        };
      });

    const open = mySessions.find((session) => !session.endedAt) ?? null;

    /** Overlap of each session with the last 24 hours, clamped to the window. */
    const overlap = (session: ConnectionSession, from: number, to: number) => {
      const start = Math.max(new Date(session.onlineAt).getTime(), from);
      const end = Math.min(
        session.endedAt ? new Date(session.endedAt).getTime() : now,
        to,
      );
      return Math.max(0, end - start);
    };

    const uptimeSeconds = Math.round(
      mySessions.reduce((total, session) => total + overlap(session, windowStart, now), 0) / 1000,
    );

    /**
     * One block per hour, oldest first.
     *
     * A number rather than a boolean, so an hour a terminal spent half up is
     * drawn as half — collapsing it to "was it up at all" would paint a gate
     * that dropped every twenty minutes the same green as one that never
     * moved, which is the fault this whole view exists to expose.
     */
    const hours = Array.from({ length: 24 }, (_, index) => {
      const from = windowStart + index * HOUR_MS;
      const to = from + HOUR_MS;
      const covered = mySessions.reduce(
        (total, session) => total + overlap(session, from, to),
        0,
      );
      return Math.min(1, covered / HOUR_MS);
    });

    return {
      ...device,
      lastSeenAt: device.last_seen_at,
      state,

      onlineSince: open?.onlineAt ?? null,
      // The end of the newest CLOSED stretch. Null while it is up, and null for
      // a terminal that has never called in — which is not "offline since", it
      // is "never here", and the card says so in its own words.
      offlineSince: open ? null : (mySessions[0]?.endedAt ?? null),
      sessions: mySessions.slice(0, 12),
      uptimeSeconds,
      // Stretches that ENDED in the window, and only through silence. Switching
      // a terminal off is not a dropout, and counting it as one would make an
      // office look worse for having tidied up.
      dropouts: mySessions.filter(
        (session) =>
          session.endedBy === 'silence' &&
          session.endedAt !== null &&
          new Date(session.endedAt).getTime() >= windowStart,
      ).length,
      hours,
      queued: queue.filter((row) => row.status !== 'failed').length,
      failed: queue.filter((row) => row.status === 'failed').length,
      peopleOnDevice: mine.length,
      peopleWithBiometrics: mine.filter((row) => row.fingerprints > 0 || row.faces > 0).length,
      fingerprints: mine.reduce((total, row) => total + row.fingerprints, 0),
      faces: mine.reduce((total, row) => total + row.faces, 0),
      unclaimed: mine.filter((row) => !row.enrolment_id).length,
    };
  });
}

/**
 * Where each mapped person stands on the hardware.
 *
 * Built once for the whole list rather than per row: three queries regardless
 * of whether the school has nine people enrolled or nine hundred, which is the
 * only shape that survives a real roll.
 *
 * The returned closure exists so the caller can splice this onto rows it is
 * already building for two different kinds of person, without either branch
 * having to know how any of it is counted.
 */
async function deviceStandings(enrolmentIds: string[]) {
  const supabase = await createClient();

  const [{ data: onDevices }, { data: devices }, { data: queued }, { data: surplus }] =
    await Promise.all([
    supabase
      .from('biometric_device_users')
      .select('device_id, enrolment_id, pushed_at, confirmed_at, fingerprints, faces, palms, photos, card_no')
      .in('enrolment_id', enrolmentIds),
    supabase.from('biometric_devices').select('id, label'),
    // Waiting or handed over, but not answered for. A failed command is not
    // "queued" — it is a fault, and it belongs on the terminal's own card where
    // there is room to say what the device returned.
    supabase
      .from('biometric_commands')
      .select('enrolment_id')
      .in('status', ['pending', 'sent'])
      .in('enrolment_id', enrolmentIds),
    /**
     * Who is over the fingerprint limit, from 0265's view.
     *
     * Read rather than computed here because the limit is a school setting and
     * the count is per device: doing it in TypeScript would mean pulling every
     * credential row for the school to answer a question about a handful of
     * people. The view is keyed on the PIN, which is how the hardware reports
     * it — a surplus finger on a PIN nobody has mapped still opens the gate.
     */
    supabase.from('biometric_finger_surplus').select('device_pin, surplus'),
  ]);

  const labelById = new Map((devices ?? []).map((device) => [device.id, device.label] as const));
  const surplusByPin = new Map(
    (surplus ?? []).map((row) => [row.device_pin, row.surplus] as const),
  );

  return (enrolmentId: string, devicePin: string) => {
    const mine = (onDevices ?? []).filter((row) => row.enrolment_id === enrolmentId);

    return {
      devices: mine.map<EnrolmentDeviceState>((row) => ({
        deviceId: row.device_id,
        label: labelById.get(row.device_id) ?? 'Removed platform',
        pushedAt: row.pushed_at,
        confirmedAt: row.confirmed_at,
        fingerprints: row.fingerprints,
        faces: row.faces,
        palms: row.palms,
        photos: row.photos,
        cardNo: row.card_no,
      })),
      confirmedOn: mine.filter((row) => row.confirmed_at).length,
      // Max, not sum — see `EnrolmentRow`. The same two fingers on three
      // terminals is two fingers.
      fingerprints: Math.max(0, ...mine.map((row) => row.fingerprints)),
      faces: Math.max(0, ...mine.map((row) => row.faces)),
      surplusFingers: surplusByPin.get(devicePin) ?? 0,
      queued: (queued ?? []).filter((row) => row.enrolment_id === enrolmentId).length,
    };
  };
}

/**
 * Every PIN the school has mapped, with the person behind it.
 *
 * Read in three queries rather than a join because the two sides live in
 * different tables and PostgREST cannot embed a relationship that is only
 * sometimes present — a row has a staff link or a student link, never both.
 */
export async function loadEnrolments(): Promise<EnrolmentRow[]> {
  await requirePage('attendance');
  const supabase = await createClient();

  const { data: enrolments } = await supabase
    .from('biometric_enrolments')
    .select('id, device_pin, staff_id, student_id')
    .order('device_pin');

  /**
   * Re-sorted numerically, because the column is text and Postgres orders it as
   * text: 1, 10, 11, 12, 2. The PIN is a number in every way that matters to
   * the person reading it — it is allocated by counting up — and a list that
   * puts 12 above 2 reads as broken rather than as sorted. `numeric: true`
   * rather than a cast, because a device somewhere in the field will report a
   * PIN with a letter in it and that row still has to land somewhere sensible.
   */
  const rows = [...(enrolments ?? [])].sort((a, b) =>
    a.device_pin.localeCompare(b.device_pin, undefined, { numeric: true }),
  );
  if (rows.length === 0) return [];

  const standing = await deviceStandings(rows.map((row) => row.id));

  const staffIds = rows.map((row) => row.staff_id).filter((id): id is string => Boolean(id));
  const studentIds = rows.map((row) => row.student_id).filter((id): id is string => Boolean(id));

  const [{ data: staff }, { data: students }] = await Promise.all([
    staffIds.length
      ? supabase
          .from('staff')
          .select('id, first_name, last_name, employee_no, department')
          .in('id', staffIds)
      : Promise.resolve({ data: [] }),
    studentIds.length
      ? supabase
          .from('students')
          .select('id, first_name, last_name, admission_no, class_name, section')
          .in('id', studentIds)
      : Promise.resolve({ data: [] }),
  ]);

  const staffById = new Map((staff ?? []).map((row) => [row.id, row]));
  const studentById = new Map((students ?? []).map((row) => [row.id, row]));

  return rows.flatMap<EnrolmentRow>((row) => {
    if (row.staff_id) {
      const person = staffById.get(row.staff_id);
      // A row whose person has been deleted is not rendered as a blank line: the
      // cascade removes it, so this only fires mid-delete and would flicker.
      if (!person) return [];
      return [
        {
          id: row.id,
          devicePin: row.device_pin,
          subject: 'staff',
          personId: person.id,
          name: fullName(person.first_name, person.last_name),
          reference: person.employee_no,
          context: person.department,
          ...standing(row.id, row.device_pin),
        },
      ];
    }

    const person = row.student_id ? studentById.get(row.student_id) : null;
    if (!person) return [];
    return [
      {
        id: row.id,
        devicePin: row.device_pin,
        subject: 'student',
        personId: person.id,
        name: fullName(person.first_name, person.last_name),
        reference: person.admission_no,
        context: [person.class_name, person.section].filter(Boolean).join(' ') || null,
        ...standing(row.id, row.device_pin),
      },
    ];
  });
}

/**
 * Who is still unmapped.
 *
 * The enrolment form offers only these. Offering everybody and failing on the
 * unique key afterwards is the same information delivered as an error, one
 * click later, in the database's words rather than the school's.
 */
export async function loadEnrolmentCandidates(): Promise<{
  staff: EnrolmentCandidate[];
  students: EnrolmentCandidate[];
}> {
  await requirePage('attendance');
  const supabase = await createClient();

  const [{ data: enrolments }, { data: staff }, { data: students }] = await Promise.all([
    supabase.from('biometric_enrolments').select('staff_id, student_id'),
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, department')
      .eq('status', 'active')
      .order('first_name'),
    supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('status', 'active')
      .eq('promoted', false)
      .order('class_name')
      .order('first_name'),
  ]);

  const takenStaff = new Set((enrolments ?? []).map((row) => row.staff_id).filter(Boolean));
  const takenStudents = new Set((enrolments ?? []).map((row) => row.student_id).filter(Boolean));

  return {
    staff: (staff ?? [])
      .filter((row) => !takenStaff.has(row.id))
      .map((row) => ({
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        reference: row.employee_no,
        context: row.department,
      })),
    students: (students ?? [])
      .filter((row) => !takenStudents.has(row.id))
      .map((row) => ({
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        reference: row.admission_no,
        context: [row.class_name, row.section].filter(Boolean).join(' ') || null,
      })),
  };
}

/**
 * Every PIN every terminal is holding, whether or not this ERP put it there.
 *
 * ── Why this list exists next to the enrolment list ────────────────────────
 * They look similar and answer opposite questions. The enrolment list is keyed
 * on people the school has mapped, so a PIN the school never mapped can never
 * appear in it — and that PIN is the interesting one. Somebody enrolled a
 * finger on the keypad during installation and never wrote it down; a vendor
 * left a test user behind; an ex-employee was removed here and not there. All
 * three are a finger that still opens the gate, and all three are invisible
 * until the device is asked what it holds and the answer is shown in full.
 *
 * ── Why the person is resolved by re-reading the enrolments ────────────────
 * It costs a few queries that the page has already run. The alternative is a
 * second copy of the staff-or-student name resolution, which is the part most
 * likely to drift — one list would start showing maiden names or dropping
 * children whose class was blank, and nobody would notice which. On a settings
 * screen that renders once, the queries are the cheaper of the two costs.
 */
export async function loadDeviceUsers(): Promise<DeviceUserRow[]> {
  await requirePage('attendance');
  const supabase = await createClient();

  const [{ data: rows }, { data: devices }, enrolments] = await Promise.all([
    supabase
      .from('biometric_device_users')
      .select(
        'id, device_id, enrolment_id, device_pin, name_on_device, card_no, has_password, fingerprints, faces, palms, photos, pushed_at, confirmed_at',
      )
      .order('device_pin'),
    supabase.from('biometric_devices').select('id, label'),
    loadEnrolments(),
  ]);

  const labelById = new Map((devices ?? []).map((device) => [device.id, device.label] as const));
  const personById = new Map(enrolments.map((row) => [row.id, row] as const));

  return (rows ?? []).map((row) => {
    const person = row.enrolment_id ? personById.get(row.enrolment_id) : null;

    return {
      id: row.id,
      deviceId: row.device_id,
      // A terminal removed from the registry takes its label with it, but its
      // rows are gone by then too — this only shows during the delete itself.
      deviceLabel: labelById.get(row.device_id) ?? 'Removed platform',
      devicePin: row.device_pin,
      nameOnDevice: row.name_on_device,
      person: person
        ? { name: person.name, subject: person.subject, reference: person.reference }
        : null,
      fingerprints: row.fingerprints,
      faces: row.faces,
      palms: row.palms,
      photos: row.photos,
      cardNo: row.card_no,
      hasPassword: row.has_password,
      pushedAt: row.pushed_at,
      confirmedAt: row.confirmed_at,
    };
  });
}

/**
 * The standing rule, the groups it could point at, and how far it has got.
 *
 * ── Why the group list is filtered by hand ─────────────────────────────────
 * `staff_groups` was created in 0202 with a permissive `using (true)` policy
 * rather than through `apply_tenant_rls`, so a select on it is NOT scoped to
 * the school by the database. Every read here therefore carries its own
 * `school_id` filter. Left off, this screen would offer a school the option of
 * syncing its terminals against another school's group — and 0264's own guard
 * would refuse it, which is the right outcome arriving at the wrong time.
 *
 * ── Why coverage is counted here rather than derived from the tabs ─────────
 * The enrolment list is every mapped person, staff and student together. The
 * question this screen has to answer is narrower — how many people the RULE
 * covers are still missing — and deriving it in the browser would mean
 * shipping the whole staff roll to compute one integer.
 */
export async function loadSyncPlan(): Promise<SyncPlan> {
  const session = await requirePage('attendance');
  const supabase = await createClient();

  const [{ data: settings }, { data: groups }, { data: members }, { data: staff }, { data: enrolments }] =
    await Promise.all([
      supabase
        .from('biometric_sync_settings')
        .select(
          'staff_group_id, auto_enrol, revoke_on_exit, pin_start, fingerprint_limit, enforce_fingerprint_limit, last_sync_at',
        )
        .eq('school_id', session.schoolId)
        .maybeSingle(),
      supabase
        .from('staff_groups')
        .select('id, group_name, description, is_active')
        .eq('school_id', session.schoolId)
        .order('group_name'),
      supabase
        .from('staff_group_members')
        .select('group_id, staff_id')
        .eq('school_id', session.schoolId),
      supabase.from('staff').select('id').eq('status', 'active'),
      supabase.from('biometric_enrolments').select('id, staff_id'),
    ]);

  const activeStaff = new Set((staff ?? []).map((row) => row.id));
  const enrolledStaff = new Set(
    (enrolments ?? []).map((row) => row.staff_id).filter((id): id is string => Boolean(id)),
  );

  // Members of a group who are not on the active roll are not counted. A group
  // still listing somebody who left is a stale roster, not nine people to sync.
  const membersOf = (groupId: string) =>
    (members ?? [])
      .filter((row) => row.group_id === groupId && activeStaff.has(row.staff_id))
      .map((row) => row.staff_id);

  const groupId = settings?.staff_group_id ?? null;
  const covered = groupId ? membersOf(groupId) : [...activeStaff];

  /**
   * Who has a PIN but nothing registered against it on any terminal.
   *
   * Read from `biometric_device_users` rather than from the enrolment list,
   * because a person can be pushed to three terminals and have enrolled a
   * finger on only one — and the honest answer to "has she enrolled" is yes.
   * So the check is "at least one platform holds something for her".
   */
  const [{ data: onDevices }, { data: surplus }] = await Promise.all([
    supabase
      .from('biometric_device_users')
      .select('enrolment_id, fingerprints, faces, palms')
      .not('enrolment_id', 'is', null),
    supabase.from('biometric_finger_surplus').select('surplus'),
  ]);

  const withBiometrics = new Set(
    (onDevices ?? [])
      .filter((row) => row.fingerprints + row.faces + row.palms > 0)
      .map((row) => row.enrolment_id),
  );

  /**
   * Which method each person can actually be recognised by.
   *
   * A set apiece rather than two counters, because somebody enrolled on three
   * terminals appears three times in the rows above and must be counted once —
   * and because the two sets deliberately overlap. A face AND a finger is the
   * combination 0265 exists to permit, so a person in both is not double
   * counted here; they are counted once in each, which is what the screen says.
   */
  const withFinger = new Set(
    (onDevices ?? []).filter((row) => row.fingerprints > 0).map((row) => row.enrolment_id),
  );
  const withFace = new Set(
    (onDevices ?? []).filter((row) => row.faces > 0).map((row) => row.enrolment_id),
  );

  const coveredEnrolmentIds = (enrolments ?? [])
    .filter((row) => row.staff_id && covered.includes(row.staff_id))
    .map((row) => row.id);

  const enrolled = covered.filter((id) => enrolledStaff.has(id)).length;

  return {
    configured: Boolean(settings),
    groupId,
    groupName: groupId
      ? ((groups ?? []).find((group) => group.id === groupId)?.group_name ?? 'A deleted group')
      : null,
    autoEnrol: settings?.auto_enrol ?? true,
    revokeOnExit: settings?.revoke_on_exit ?? true,
    pinStart: settings?.pin_start ?? 1,
    fingerprintLimit: settings?.fingerprint_limit ?? 1,
    enforceFingerprintLimit: settings?.enforce_fingerprint_limit ?? true,
    lastSyncAt: settings?.last_sync_at ?? null,

    groups: (groups ?? [])
      .filter((group) => group.is_active)
      .map((group) => ({
        id: group.id,
        name: group.group_name,
        description: group.description,
        members: membersOf(group.id).length,
      })),

    covered: covered.length,
    enrolled,
    missing: covered.length - enrolled,
    outside: activeStaff.size - covered.length,
    awaitingBiometrics: coveredEnrolmentIds.filter((id) => !withBiometrics.has(id)).length,
    overLimit: (surplus ?? []).length,
    surplusFingers: (surplus ?? []).reduce((total, row) => total + row.surplus, 0),
    withFinger: withFinger.size,
    withFace: withFace.size,
  };
}
