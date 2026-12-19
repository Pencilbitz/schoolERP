import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { fireAlert, newAlertSweep } from '@/features/communication/alert-dispatch';
import { SCHEDULED_ALERTS } from '@/features/communication/alert-catalogue';
import { loadClassDues, type ClassDuesLine } from '@/features/fees/student-fee-data';
/*
  The app's own formatter, not a second one written here.

  `ClassDues` figures are in RUPEES — `formatCurrency` renders them straight,
  with no division — and a reminder that invented its own formatting would
  eventually disagree with the register the office is reading off. The first
  draft of this file divided by 100 on the assumption they were paise, which
  would have quoted every parent one hundredth of what they owe.
*/
import { formatCurrency } from '@/lib/format';
import { formatDays } from '@/features/attendance/status-types';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The sweeper for the alerts that LOOK AHEAD.
 *
 * ── Why half the catalogue cannot be event-driven ─────────────────────────
 * Most automatic alerts are consequences: a receipt was issued, a visitor
 * arrived, leave was approved. Something happened in the application, and the
 * action that made it happen fires the alert (`notifyAlert`, called from the
 * server actions themselves).
 *
 * The rest have no such moment. Nothing happens in this system on a child's
 * birthday, or on the fourth consecutive day of an absence, or thirty days
 * before a bus's insurance lapses — the fact becomes true while nobody is
 * looking at it. Those need somebody to ask, once a day, "what is true now?",
 * and that is this route.
 *
 * ── Why a route and not pg_cron ───────────────────────────────────────────
 * Same reason as its two neighbours (`/api/communication/dispatch`,
 * `/api/library/notifications-dispatch`): sending an email means calling out
 * through `lib/messaging`, which lives in the Node process, and Postgres
 * cannot. What calls this is a scheduler outside the app, and the only thing
 * that matters is that a stranger cannot.
 *
 *   ALERTS_DISPATCH_SECRET=…                   (server env, never NEXT_PUBLIC_)
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * Without the secret set the endpoint refuses everything — a sweeper that
 * quietly accepted anonymous requests would be worse than one that never runs,
 * because this one messages a school's families.
 *
 * ── Why `send_hour` is honoured here and nowhere else ─────────────────────
 * "At 09:00" is a promise only something that runs repeatedly can keep. An
 * event-driven alert fires when the thing happens, which is the only time it
 * could — a receipt announced at nine the next morning is not a receipt
 * notification. So the hour is read here, and the alerts screen says as much
 * beside the control.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * Thirty finders, each asking "what is true now?" across every school, and a
 * message for every hit. Cut that off at the default and the schools late in
 * the loop are simply never asked — silently, and again every hour.
 */
export const maxDuration = 300;

/** How far out of step a caller's clock may be. */
const TOLERANCE_SECONDS = 300;

/**
 * The cap that used to sit here, and why it is gone.
 *
 * `MAX_PER_ALERT = 200` existed because this route SENT. Each hit meant a
 * gateway call inside this request, so an alert matching twenty-five thousand
 * students was twenty-five thousand HTTP calls in one invocation — which would
 * not finish, and would spend a school's balance trying.
 *
 * Since 0430 it queues. A hit is one row in `message_outbox`; twenty-five
 * thousand of them is one insert statement, and what leaves the building is
 * decided later by a worker that paces itself against the gateway's real limit
 * (`lib/messaging/rate-limit.ts`) and can be stopped by switching the schedule
 * off. The cap is no longer protecting anything that is still true.
 *
 * What it WAS doing, right up until this session, is silencing parents. The two
 * finders with no date filter — `student.document_missing` and
 * `admission.documents_pending` — match every outstanding document a school
 * has. At twenty-five thousand students they were capped on every sweep, so the
 * families past the two-hundredth were never told, every day, for as long as
 * the document stayed outstanding.
 *
 * ── What still bounds this route ──────────────────────────────────────────
 * The finders themselves. Every one is filtered — by date, by status, by a
 * rule's own classes — and 0436 made them ask the database rather than fold
 * over the first thousand rows PostgREST returns. A school with ten thousand
 * genuinely outstanding documents has ten thousand parents to tell, and this
 * route's job is to say so, not to decide that the first two hundred are enough.
 */

/**
 * How many rows PostgREST will ever hand back, no matter what was asked for.
 *
 * A truncated read is a SUCCESSFUL read — no error, no warning, and a fold over
 * what arrived cannot know about what did not. Every finder in this file used
 * to end at this number; they ask the database directly now (0436) and return
 * whole answers. What remains capped is the rules query below, which is
 * estate-wide, and a handful of naturally narrow single-day lookups.
 *
 * Exactly this many rows is therefore not proof of truncation but is always
 * worth saying out loud, which is what `truncated` in the response does.
 */
const POSTGREST_MAX_ROWS = 1000;

type Admin = ReturnType<typeof createAdminClient>;

function unauthorised() {
  return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
}

/**
 * Calendar arithmetic on a civil date, never on an instant.
 *
 * The previous version took a `Date` and ended in `toISOString()`, which is
 * UTC: a run at 00:30 IST serialised to the day before, so a birthday sweep in
 * the small hours looked up yesterday's birthdays. Anchoring the string at UTC
 * midnight and stepping whole days keeps the answer a date, which is what the
 * rules are written in.
 */
function addDays(isoDate: string, days: number): string {
  const copy = new Date(`${isoDate}T00:00:00Z`);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy.toISOString().slice(0, 10);
}

/**
 * The wall clock a school reads, wherever this happens to execute.
 *
 * `send_hour` is stored as a bare integer and shown to the school as "09:00".
 * It has no timezone, because to the school there is only one. The route used
 * to compare it against `new Date().getHours()` — the clock of the platform —
 * and no TZ is set in `vercel.json` or anywhere else, so on the deploy that is
 * UTC. A school asking for nine in the morning was being swept at 09:00 UTC,
 * which is 14:30 for them: every scheduled alert in the product arriving five
 * and a half hours late, every day, with nothing to show it had.
 *
 * So the hour and the date both come off this, and the only clock this file
 * consults is the one the rules were written against.
 */
function istWallClock(at: Date): { date: string; hour: number; day: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    // `hour12: false` alone yields "24" at midnight in some engines. h23 is the
    // one spelling that means 00-23 everywhere.
    hourCycle: 'h23',
  }).formatToParts(at);

  const field = (type: string) => parts.find((part) => part.type === type)?.value ?? '';

  return {
    date: `${field('year')}-${field('month')}-${field('day')}`,
    hour: Number(field('hour')),
    day: Number(field('day')),
  };
}

interface Rule {
  school_id: string;
  event_key: string;
  lead_days: number;
  send_hour: number | null;
}

/* -------------------------------------------------------------------------- */
/* What each scheduled alert is looking for                                   */
/* -------------------------------------------------------------------------- */

/**
 * What this rule has already alerted about today.
 *
 * ── The bug this exists to fix ─────────────────────────────────────────────
 * The gate used to be `hour !== rule.send_hour → skip`, which assumes a sweep
 * lands in EVERY hour. Nothing guarantees that. GitHub's scheduler is
 * best-effort and drops runs under load: measured over three days on this
 * repository, an hourly schedule delivered about seven runs a day at
 * unpredictable hours, and the 09:00 IST hour — the default `send_hour`, and
 * the one the single configured rule on this deployment uses — did not come up
 * once. So that rule had never fired, and nothing anywhere said so. A missed
 * hour was not a late alert, it was a silently lost day.
 *
 * ── Why the hour cannot simply be dropped ──────────────────────────────────
 * Because then every sweep would re-send. The hour was doing two jobs at once:
 * "not before nine" and "only once". Only the first is really about the hour.
 * The second is about whether the work is done, and that is a question this
 * table can answer — which makes the alert idempotent per DAY rather than per
 * HOUR, and therefore indifferent to when the sweep actually runs.
 *
 * ── Why per entity and not per rule ────────────────────────────────────────
 * A birthday rule fires once per child. If a run greets three of ten children
 * and then hits its time budget, a rule-level "already ran today" would strand
 * the other seven until tomorrow — turning a timeout into seven missed
 * birthdays. Per entity, the next run picks up exactly the seven left.
 *
 * ── Why ANY log row counts, even a failed one ──────────────────────────────
 * `status` is deliberately not filtered. An alert that errored for one child
 * will not be retried until tomorrow, and that is the conservative direction:
 * the cost of not retrying is one missed greeting, the cost of retrying a
 * partial success is a parent's phone buzzing twice for the same thing, and
 * this system sends to families who did not ask for either.
 */
interface AlertedToday {
  ids: Set<string>;
  ranToday: boolean;
  truncated: boolean;
}

async function alertedToday(
  admin: Admin,
  schoolId: string,
  eventKey: string,
  istDate: string,
): Promise<AlertedToday> {
  const { data } = await admin
    .from('communication_alert_log')
    .select('entity_id')
    .eq('school_id', schoolId)
    .eq('event_key', eventKey)
    // The IST civil day, expressed with its offset so Postgres does the
    // conversion. Building a UTC instant here would reintroduce exactly the
    // midnight bug `addDays` above was written to kill.
    .gte('fired_at', `${istDate}T00:00:00+05:30`)
    .limit(POSTGREST_MAX_ROWS);

  const rows = data ?? [];
  const ids = new Set(
    rows.map((row) => row.entity_id).filter((id): id is string => typeof id === 'string'),
  );

  return { ids, ranToday: rows.length > 0, truncated: rows.length >= POSTGREST_MAX_ROWS };
}

/**
 * The same answer for every rule of one school, in one read.
 *
 * ── What the loop below used to do ─────────────────────────────────────────
 * `alertedToday` above, once per rule: same table, same school, same day,
 * differing only in `event_key`. `SCHEDULED_ALERTS` holds seventeen keys and
 * `communication_alert_rules` is unique on `(school_id, event_key)`, so a
 * school with every scheduled alert switched on asked seventeen times — and it
 * asked on every pass after its `send_hour`, not once a day, because the gate
 * above is "not before nine" and the log is what makes a second pass harmless.
 * The hourly schedule therefore spends 17 × 15 reads per fully armed school
 * per day, which is ~127,000 across five hundred of them to answer one
 * question seven and a half thousand times.
 *
 * ── Why it is equivalent, rule by rule ────────────────────────────────────
 * The per-rule read is this one plus `.eq('event_key', …)`, so grouping the
 * rows by `event_key` here reproduces each rule's own answer exactly:
 *
 *   `ids`       the non-null `entity_id`s of that rule's rows. Identical,
 *               because a rule under the ceiling had every one of its rows.
 *   `ranToday`  rows existed. Identical.
 *   `truncated` the per-rule read returned `min(count, 1000)` rows and tested
 *               `>= 1000`, which is true exactly when the real count is 1,000
 *               or more. That real count is what is tested here, so the same
 *               rules are skipped — and a skipped rule never reads `ids`,
 *               which is why a partial set could never have been used anyway.
 *
 * No ordering is involved: both shapes fold their rows into a Set.
 *
 * ── Why it can answer `null`, and what happens then ───────────────────────
 * The aggregate is paged rather than capped, so it must have a ceiling of its
 * own, and the honest ceiling is what the loop it replaces would have read at
 * worst: 1,000 rows per rule. Past that — a school that really has fired
 * thousands of alerts today, which is the case the per-rule ceiling already
 * skips — this gives up and the caller falls back to `alertedToday` per rule,
 * reading no more than it would have read before this function existed.
 */
async function alertedTodayByEvent(
  admin: Admin,
  schoolId: string,
  eventKeys: string[],
  istDate: string,
): Promise<Map<string, AlertedToday> | null> {
  let rows: { event_key: string; entity_id: string | null }[];

  try {
    rows = await selectAll<{ event_key: string; entity_id: string | null }>(
      () =>
        admin
          .from('communication_alert_log')
          .select('event_key, entity_id')
          .eq('school_id', schoolId)
          .in('event_key', eventKeys)
          // Same IST civil day, same offset, same reason as above.
          .gte('fired_at', `${istDate}T00:00:00+05:30`) as never,
      {
        label: 'communication_alert_log/today',
        maxRows: POSTGREST_MAX_ROWS * Math.max(eventKeys.length, 1),
      },
    );
  } catch (error) {
    console.error(
      `alerts sweep: today's log for ${schoolId} could not be read in one pass ` +
        `(${error instanceof Error ? error.message : String(error)}) — reading it per rule`,
    );
    return null;
  }

  const counted = new Map<string, { ids: Set<string>; count: number }>();
  for (const key of eventKeys) counted.set(key, { ids: new Set(), count: 0 });

  for (const row of rows) {
    const held = counted.get(row.event_key);
    // Only the keys asked for are in the map, and the query asked for exactly
    // those — a row for anything else is somebody else's and is not counted.
    if (!held) continue;
    held.count += 1;
    if (typeof row.entity_id === 'string') held.ids.add(row.entity_id);
  }

  return new Map(
    [...counted].map(([key, held]) => [
      key,
      {
        ids: held.ids,
        ranToday: held.count > 0,
        truncated: held.count >= POSTGREST_MAX_ROWS,
      },
    ]),
  );
}

/**
 * Every still-open instalment in a school, with its dates, once per sweep.
 *
 * ── Why this reads the fee register rather than the fee tables ─────────────
 * Because "what does this family owe" is not a query, it is an arithmetic:
 * price grid, category, concessions, optional-head take-up, waivers, tax basis,
 * allocated receipts and a closed year's frozen fines. `loadClassDues` is where
 * that lives, and a sweeper that re-implemented any part of it would eventually
 * quote a parent a figure their own fee card contradicts — which is the one
 * failure a fee reminder cannot survive. So this calls the register, elevated
 * and school-scoped, and does no money maths of its own.
 *
 * ── Why it is memoised per run ─────────────────────────────────────────────
 * Three rules can want it — due reminder, overdue notice and instalment due —
 * and a school's whole register is the same answer for all three. Without the
 * memo a school with all three switched on walks every class three times.
 *
 * ── The cost, said out loud ────────────────────────────────────────────────
 * This is the most expensive finder in the file by a wide margin: one register
 * build per class, and a register build is a dozen reads. A school of forty
 * classes pays that once an hour, and only if it has a fee rule switched on.
 * It is bounded by the hour and by the rule, not by the number of families.
 */
async function openFeeLines(
  admin: Admin,
  schoolId: string,
  memo: Map<string, ClassDuesLine[]>,
): Promise<ClassDuesLine[]> {
  const held = memo.get(schoolId);
  if (held) return held;

  /*
    Active sessions only.

    A class in a year the school has closed still has a register, and every
    unpaid instalment in it is still "open" — so without this filter the first
    sweep would chase every family for every year the school has ever run.
  */
  const { data: sessions } = await admin
    .from('academic_sessions')
    .select('id')
    .eq('school_id', schoolId)
    .eq('is_active', true);

  const sessionIds = (sessions ?? []).map((row) => row.id);
  if (sessionIds.length === 0) {
    memo.set(schoolId, []);
    return [];
  }

  const { data: classes } = await admin
    .from('classes')
    .select('id')
    .eq('school_id', schoolId)
    .in('academic_session_id', sessionIds);

  const lines: ClassDuesLine[] = [];
  for (const klass of classes ?? []) {
    // Serial, not parallel. Each of these is a dozen reads against a database
    // whose connection budget is the thing SCALE-PLAN is about, and forty
    // classes fanned out at once is forty registers competing for it.
    const dues = await loadClassDues(klass.id, {
      elevated: { schoolId },
      perLine: true,
    });
    lines.push(...dues.lines);
  }

  memo.set(schoolId, lines);
  return lines;
}

/**
 * One message per FAMILY, not one per fee head.
 *
 * A child with tuition, transport and a lab fee open on the same date owes one
 * sum on one date, and three messages saying so is three times the noise and one
 * annoyed parent. The lines are summed per student and the amount quoted is the
 * total — which is also the figure the office would read off the register.
 *
 * `dueOn` is the EARLIEST date in the group, because that is the one the family
 * has to act on first and the one an overdue notice is about.
 */
function perFamily(
  lines: ClassDuesLine[],
): { id: string; name: string; amount: number; dueOn: string | null; label: string | null }[] {
  const byStudent = new Map<
    string,
    { id: string; name: string; amount: number; dueOn: string | null; label: string | null }
  >();

  for (const line of lines) {
    const held = byStudent.get(line.studentId);
    if (!held) {
      byStudent.set(line.studentId, {
        id: line.studentId,
        name: line.studentName,
        amount: line.open,
        dueOn: line.dueOn,
        label: line.installmentName,
      });
      continue;
    }
    held.amount += line.open;
    if (line.dueOn && (!held.dueOn || line.dueOn < held.dueOn)) held.dueOn = line.dueOn;
  }

  return [...byStudent.values()];
}

/**
 * Everyone whose birthday falls on the day this rule is aiming at.
 *
 * `lead_days` shifts the target date, so a school that greets families the day
 * before gets `lead_days = 1` rather than a second alert. Compared on month and
 * day in SQL rather than in TypeScript, because a hundred and fifty rows is
 * cheap and fifteen thousand would not be.
 */
async function birthdaysOn(
  admin: Admin,
  table: 'students' | 'staff',
  schoolId: string,
  on: string,
): Promise<{ id: string; name: string }[]> {
  const { data } = await admin.rpc(
    table === 'students' ? 'alerts_student_birthdays' : 'alerts_staff_birthdays',
    { p_school: schoolId, p_on: on },
  );
  return (data ?? []) as { id: string; name: string }[];
}

/**
 * Children absent every marked day in a run ending yesterday.
 *
 * ── Why yesterday and not today ───────────────────────────────────────────
 * A register is marked during the school day and often corrected during it. A
 * sweep at nine in the morning that read today's rows would announce a run
 * built on a register nobody has finished, and the correction an hour later
 * cannot unsend a message.
 *
 * ── Why "every marked day" and not "every calendar day" ───────────────────
 * A weekend, a holiday and a day the register was never taken are all days
 * with no row, and treating a gap as attendance would break a genuine run in
 * half — a child absent Friday and Monday would never reach three. Only the
 * days the school actually marked count, which is the same reading the
 * attendance reports use.
 */
async function continuousAbsence(
  admin: Admin,
  schoolId: string,
  threshold: number,
  today: string,
): Promise<{ id: string; days: number; name: string }[]> {
  const { data } = await admin.rpc('alerts_continuous_absence', {
    p_school: schoolId,
    p_threshold: threshold,
    p_today: today,
  });

  return ((data ?? []) as { student_id: string; days: number; student_name: string }[]).map(
    (row) => ({ id: row.student_id, days: row.days, name: row.student_name }),
  );
}

/** Vehicle paperwork falling due within the rule's lead time. */
async function expiringVehicleDocuments(
  admin: Admin,
  schoolId: string,
  on: string,
): Promise<{ id: string; vehicle: string; document: string; expiry: string }[]> {
  const { data } = await admin
    .from('transport_compliance_documents')
    .select('id, owner_type, owner_id, document_type, expiry_date')
    .eq('school_id', schoolId)
    .eq('owner_type', 'vehicle')
    .eq('expiry_date', on);

  if (!data || data.length === 0) return [];

  const { data: vehicles } = await admin
    .from('transport_vehicles')
    .select('id, registration_no')
    .in('id', data.map((row) => row.owner_id));

  const plate = new Map((vehicles ?? []).map((row) => [row.id, row.registration_no]));

  return data.map((row) => ({
    id: row.id,
    vehicle: plate.get(row.owner_id) ?? '',
    document: row.document_type,
    expiry: row.expiry_date ?? on,
  }));
}

/** The 'YYYY-MM' before the month `date` falls in. */
function previousMonthOf(isoDate: string): string {
  const [year, month] = isoDate.split('-').map(Number);
  // `month - 2`: month is 1-based, so month - 1 is this month's 0-based index
  // and one less is the month before. Date.UTC rolls the year over for January.
  const first = new Date(Date.UTC(year, month - 2, 1));
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The calendar day after `on`, for a half-open timestamp range. */
function nextDay(on: string): string {
  const date = new Date(`${on}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * Children whose names one query answers for, keyed by id.
 *
 * Still one read per sweep rather than one per child — what changed is that it
 * is chunked and paged (`selectAllIn`). The caller passes every child with a
 * vaccination falling due on one day, and a school running a drive can have
 * more of those than the 1,000 rows PostgREST hands back: past the thousandth,
 * the parent was told their child's name was blank. The ids go out `IN_CHUNK`
 * at a time for the other half of that bug — an `.in(…)` list of several
 * thousand uuids is a URL the proxy in front of PostgREST refuses outright.
 *
 * The failure stays swallowed, deliberately. The read it replaces destructured
 * `{ data }` and ignored `error`, so an unreadable `students` table meant blank
 * names and an alert that still fired; `selectAllIn` throws instead, and an
 * uncaught throw here would 500 the whole estate's sweep. So it is caught, said
 * out loud, and the names are whichever ones arrived.
 */
async function studentNames(
  admin: Admin,
  ids: string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();

  let rows: { id: string; first_name: string; last_name: string | null }[] = [];
  try {
    rows = await selectAllIn<{ id: string; first_name: string; last_name: string | null }>(
      [...new Set(ids)],
      (chunk) =>
        admin.from('students').select('id, first_name, last_name').in('id', chunk) as never,
      { label: 'students/alert-names' },
    );
  } catch (error) {
    console.error(
      'alerts sweep: student names could not be read',
      error instanceof Error ? error.message : String(error),
    );
  }

  return new Map(
    rows.map((row) => [row.id, [row.first_name, row.last_name].filter(Boolean).join(' ')]),
  );
}

/** Vaccinations falling due on the day the rule is aiming at. */
async function immunizationsDue(
  admin: Admin,
  schoolId: string,
  on: string,
): Promise<{ id: string; studentId: string; studentName: string; vaccine: string; due: string }[]> {
  const { data } = await admin
    .from('student_immunizations')
    .select('id, student_id, vaccine_name, next_due_date')
    .eq('school_id', schoolId)
    .eq('next_due_date', on);

  if (!data || data.length === 0) return [];

  const names = await studentNames(admin, data.map((row) => row.student_id));

  return data.map((row) => ({
    id: row.id,
    studentId: row.student_id,
    studentName: names.get(row.student_id) ?? '',
    vaccine: row.vaccine_name,
    due: row.next_due_date ?? on,
  }));
}

/**
 * Enquiries whose promised call-back lands on the target day.
 *
 * ── Why this is aimed at one person and not at "staff" ────────────────────
 * `assigned_to` is who promised to ring back. Resolving the rule's audience in
 * full instead would tell the whole staff room about every enquiry, which is
 * how a useful alert becomes one people filter out. The column points at
 * `profiles`, so it is translated to the `staff` row `audienceFor` speaks in;
 * an enquiry assigned to nobody, or to a profile with no staff record, is
 * returned with a null and reaches the rule's audience as before.
 */
async function callbacksDue(
  admin: Admin,
  schoolId: string,
  on: string,
): Promise<{ id: string; reference: string; contact: string; staffId: string | null }[]> {
  const { data } = await admin
    .from('front_office_enquiries')
    .select('id, enquiry_no, enquirer_name, assigned_to, sla_due_at, status')
    .eq('school_id', schoolId)
    .gte('sla_due_at', `${on}T00:00:00`)
    .lt('sla_due_at', `${nextDay(on)}T00:00:00`)
    .neq('status', 'closed');

  if (!data || data.length === 0) return [];

  const profileIds = data.map((row) => row.assigned_to).filter((id): id is string => Boolean(id));
  const byProfile = new Map<string, string>();
  if (profileIds.length > 0) {
    const { data: staff } = await admin
      .from('staff')
      .select('id, profile_id')
      .eq('school_id', schoolId)
      .in('profile_id', [...new Set(profileIds)]);
    for (const row of staff ?? []) {
      if (row.profile_id) byProfile.set(row.profile_id, row.id);
    }
  }

  return data.map((row) => ({
    id: row.id,
    reference: row.enquiry_no ?? '',
    contact: row.enquirer_name ?? '',
    staffId: row.assigned_to ? byProfile.get(row.assigned_to) ?? null : null,
  }));
}

/**
 * Exams whose marks are still not in, as the entry window closes.
 *
 * `ends_on` is the last paper, which is the date marks are worked back from —
 * there is no separate "marks due" column, and inventing one in this file
 * would put a deadline in the sweeper that no screen shows. A published exam is
 * excluded: its marks are in by definition.
 */
async function examsAwaitingMarks(
  admin: Admin,
  schoolId: string,
  on: string,
): Promise<{ id: string; name: string; due: string }[]> {
  const { data } = await admin
    .from('exams')
    .select('id, name, ends_on, published_on')
    .eq('school_id', schoolId)
    .eq('ends_on', on)
    .is('published_on', null);

  return (data ?? []).map((row) => ({ id: row.id, name: row.name, due: row.ends_on ?? on }));
}

/**
 * Paperwork a family still owes the office.
 *
 * Only rows the school has actually raised — `student_documents` with a
 * `pending` status. A required type with no row at all is a different fact
 * ("nobody has asked for it yet") and announcing it would tell four hundred
 * families about a checklist the office has not started.
 */
async function studentDocumentsPending(
  admin: Admin,
  schoolId: string,
): Promise<{ id: string; studentId: string; studentName: string; document: string }[]> {
  const { data } = await admin.rpc('alerts_student_documents_pending', {
    p_school: schoolId,
  });

  return (
    (data ?? []) as { id: string; student_id: string; student_name: string; document: string }[]
  ).map((row) => ({
    id: row.id,
    studentId: row.student_id,
    studentName: row.student_name,
    document: row.document,
  }));
}

/** Documents an applicant has not handed in yet. */
async function admissionDocumentsPending(
  admin: Admin,
  schoolId: string,
): Promise<
  {
    id: string;
    enquiryId: string;
    studentName: string;
    contact: string;
    applicationNo: string;
    document: string;
  }[]
> {
  const { data } = await admin.rpc('alerts_admission_documents_pending', {
    p_school: schoolId,
  });

  return (
    (data ?? []) as {
      id: string;
      enquiry_id: string;
      student_name: string;
      contact: string;
      application_no: string;
      document: string;
    }[]
  ).map((row) => ({
    id: row.id,
    enquiryId: row.enquiry_id,
    studentName: row.student_name,
    contact: row.contact,
    applicationNo: row.application_no,
    document: row.document,
  }));
}

/**
 * Last month's register, per child.
 *
 * ── What counts as a day ──────────────────────────────────────────────────
 * `holiday` rows are not school days and are excluded from the denominator —
 * counting them would hand every family a percentage in the seventies and a
 * fortnight of phone calls. `late` counts as present, because the child was
 * there; a school that wants lateness reported asks for the late-arrival
 * alert, which is a different question. A day marked with a 50% status counts
 * half (0630), so `present` may hold a half.
 */
async function monthlyAttendance(
  admin: Admin,
  schoolId: string,
  month: string,
): Promise<{ studentId: string; name: string; present: number; total: number; percentage: number }[]> {
  const { data } = await admin.rpc('alerts_monthly_attendance', {
    p_school: schoolId,
    p_month: month,
  });

  return (
    (data ?? []) as {
      student_id: string;
      student_name: string;
      /** Numeric since 0630 — a half day counts half, so 19.5 is a real answer. */
      present: number | string;
      total: number;
      percentage: number;
    }[]
  ).map((row) => ({
    studentId: row.student_id,
    name: row.student_name,
    present: Number(row.present),
    total: row.total,
    percentage: row.percentage,
  }));
}

/* -------------------------------------------------------------------------- */
/* The sweep                                                                  */
/* -------------------------------------------------------------------------- */

export async function POST(request: Request) {
  const secret = process.env.ALERTS_DISPATCH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: 'Scheduled alerts are not configured.' }, { status: 503 });
  }

  const timestamp = request.headers.get('x-dispatch-timestamp');
  const signature = request.headers.get('x-dispatch-signature');
  if (!timestamp || !signature) return unauthorised();

  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) return unauthorised();

  const expected = createHmac('sha256', secret).update(timestamp).digest('hex');
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  if (given.length !== want.length || !timingSafeEqual(given, want)) return unauthorised();

  /**
   * One school, or the whole estate.
   *
   * The per-school job runner (0433) posts `{ school_id, run_at }` and calls
   * this route once per school, in parallel, so that no school waits behind
   * another and every request is sized to fit inside a function's sixty
   * seconds. An empty body is the original whole-estate sweep — what
   * `npm run sweep` sends, and what runs anywhere no worker is deployed.
   *
   * `school_id` is not a permission decision. This endpoint holds no session
   * and is gated by the HMAC above; the parameter narrows work the caller
   * could already have asked for in full, and each rule is still elevated to
   * its own school below.
   */
  let only: string | null = null;
  let runAt: Date | null = null;
  try {
    const body = (await request.json()) as { school_id?: unknown; run_at?: unknown };
    if (typeof body?.school_id === 'string' && body.school_id) only = body.school_id;
    if (typeof body?.run_at === 'string' && body.run_at) {
      const parsed = new Date(body.run_at);
      if (!Number.isNaN(parsed.getTime())) runAt = parsed;
    }
  } catch {
    // No body, or not JSON. Both mean "sweep everything", which is what every
    // caller sent before this parameter existed.
  }

  const admin = createAdminClient();

  /**
   * The hour the run is FOR, not the hour a worker got round to it.
   *
   * A queue absorbs delay, and reading the wall clock here would throw away
   * exactly the alerts it was absorbing delay for: a 09:00 run picked up at
   * 09:04 still matches `send_hour = 9`, but the same run retried at 10:01
   * would silently match nothing and be recorded as a success.
   *
   * Both branches then read IST, because that is the clock `send_hour` was
   * written in — see `istWallClock`. There is no longer a per-caller
   * difference in what "nine o'clock" means.
   */
  const clock = istWallClock(runAt ?? new Date());
  const hour = clock.hour;

  /**
   * Every enabled scheduled rule, across every school, in one read.
   *
   * The alternative — a query per school — costs a round trip for each of them
   * to discover that most have nothing switched on.
   */
  let query = admin
    .from('communication_alert_rules')
    .select('school_id, event_key, lead_days, send_hour')
    .eq('is_enabled', true)
    .in('event_key', [...SCHEDULED_ALERTS]);

  if (only) query = query.eq('school_id', only);

  const { data: rules, error } = await query;

  /**
   * The one read in this file that is still estate-wide.
   *
   * Thirty rules apiece at five hundred schools is fifteen thousand rows, of
   * which PostgREST returns a thousand — so the whole-estate sweep would
   * silently serve the first ~33 schools and never learn about the rest. That
   * is the exact failure the per-school runner (0433) removes: the worker
   * passes `school_id`, so each call reads one school's ~30 rules and the cap
   * is never in sight.
   *
   * Left as a warning rather than paginated, because the fix is to stop
   * calling this path at estate scale, not to fetch fifteen thousand rules
   * into Node.
   */
  const truncated: string[] = [];
  if (!only && (rules?.length ?? 0) >= POSTGREST_MAX_ROWS) {
    truncated.push(
      `communication_alert_rules:${rules?.length} rows — PostgREST caps at ` +
        `${POSTGREST_MAX_ROWS}, so schools past this point were not swept. ` +
        `Use the per-school runner.`,
    );
  }

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const fired: Record<string, number> = {};
  const skipped: string[] = [];
  /**
   * How many this sweep found, per alert.
   *
   * What `dropped` used to be. It counted the families the cap silenced; with
   * the cap gone there are none, and the honest replacement is the size of the
   * job — because "this alert queued 9,400 messages" is the number somebody
   * wants when a school asks why its bill moved, and it is the number that
   * would have made the cap visible years earlier.
   *
   * A predicate rather than a count after the fact, because the same shape
   * dropped into ten call sites unchanged when it was a cap and still does.
   */
  /*
   * One scratchpad for the whole sweep.
   *
   * Every alert below fires once PER ROW it finds — one per birthday, one per
   * absence run, one per expiring document — and most of the reads behind each
   * firing are the same for every row under the same rule: the rule itself, its
   * templates, the school's name, the roll it is narrowed to, the module's
   * opt-outs and the school's channel-routing policy. They were being read
   * again for every child. This holds them for the length of this run and is
   * dropped with it, so a rule somebody switches off mid-morning is honoured by
   * the next sweep rather than cached into silence. See `AlertSweepCache`.
   */
  const sweep = newAlertSweep();

  /** One fee register per school per run — see `openFeeLines`. */
  const feeLines = new Map<string, ClassDuesLine[]>();

  /**
   * Today's log, once per school rather than once per rule.
   *
   * ── Why it is lazy and not a prefetch ─────────────────────────────────────
   * Most hours most schools have nothing due — `hour < wanted` sends the loop
   * past every one of their rules without reading anything — and a prefetch
   * would charge each of those schools a query to learn that. Filled on the
   * first rule that actually gets past the hour gate, this reads strictly no
   * more often than the per-rule version it replaces: once for a school with
   * work, never for a school without.
   *
   * ── Why the whole school's keys and not just the rule's ───────────────────
   * Because the saving IS the other rules. The keys come from `rules`, which is
   * already in hand, so the one read answers for every rule of that school that
   * this pass will reach.
   *
   * `null` means `alertedTodayByEvent` gave up on its ceiling and this school
   * reads per rule, exactly as before. Remembered so the decision is made once
   * rather than re-attempted for each of its seventeen rules.
   */
  const keysBySchool = new Map<string, string[]>();
  for (const rule of (rules ?? []) as Rule[]) {
    const held = keysBySchool.get(rule.school_id);
    if (held) {
      if (!held.includes(rule.event_key)) held.push(rule.event_key);
    } else {
      keysBySchool.set(rule.school_id, [rule.event_key]);
    }
  }

  const logToday = new Map<string, Map<string, AlertedToday> | null>();

  const alertedTodayFor = async (rule: Rule): Promise<AlertedToday> => {
    if (!logToday.has(rule.school_id)) {
      logToday.set(
        rule.school_id,
        await alertedTodayByEvent(
          admin,
          rule.school_id,
          keysBySchool.get(rule.school_id) ?? [rule.event_key],
          clock.date,
        ),
      );
    }

    return (
      logToday.get(rule.school_id)?.get(rule.event_key) ??
      // The fallback, and the only read this rule then costs — the same call,
      // with the same arguments, that this loop made before the batch existed.
      (await alertedToday(admin, rule.school_id, rule.event_key, clock.date))
    );
  };

  const found: Record<string, number> = {};

  /**
   * Counts what this run will act on, and drops what it already did.
   *
   * One predicate rather than a filter per case, because all ten finders
   * return rows carrying an `id` and every one of them needs the same two
   * questions asked. A dedupe added to nine of ten call sites is the kind of
   * omission nobody sees until a parent is greeted twice.
   */
  const repeated: Record<string, number> = {};

  const counting =
    (eventKey: string, already: ReadonlySet<string>) =>
    (row: { id: string } | { studentId: string }) => {
      /*
        The id that was LOGGED, which is not always the one named `id`.

        Nine finders return rows whose `id` is the entity `fireAlert` records.
        `monthlyAttendance` returns `studentId`, and it is that value which goes
        into `entity.id` — so keying the dedupe on `id` would have compared
        against something never written and re-sent every summary. A union
        rather than two optional fields, so a finder added later that carries
        neither fails to compile instead of silently losing its dedupe.
      */
      const key = 'id' in row ? row.id : row.studentId;

      if (already.has(key)) {
        repeated[eventKey] = (repeated[eventKey] ?? 0) + 1;
        return false;
      }
      found[eventKey] = (found[eventKey] ?? 0) + 1;
      return true;
    };

  for (const rule of (rules ?? []) as Rule[]) {
    /**
     * The hour the school asked for, as a FLOOR rather than as an equality.
     *
     * `null` — "as it happens" — has no meaning for an alert nobody triggers,
     * so it is still read as nine in the morning.
     *
     * What changed is the comparison. `hour !== wanted` meant the alert could
     * only ever fire inside one 60-minute window per day, which is safe only
     * if a sweep is guaranteed to land in every window — and no scheduler this
     * project can afford guarantees that. See `alertedToday` for the measured
     * failure. `hour < wanted` says "not before nine", which is the only thing
     * the school actually asked for; "only once" is now answered by the log.
     *
     * The trade is explicit: an alert can now arrive LATE — at whatever hour
     * the first sweep after nine happens to run — where before it arrived on
     * time or never. Late is strictly better than never for every alert in the
     * catalogue, and unlike never, it is visible.
     */
    const wanted = rule.send_hour ?? 9;
    if (hour < wanted) {
      skipped.push(`${rule.event_key}@${wanted} (not yet)`);
      continue;
    }

    const done = await alertedTodayFor(rule);

    if (done.truncated) {
      /*
        A thousand log rows for one rule today means the set below is partial,
        and a partial set re-sends whatever fell off the end. Skipping the rule
        is the direction that cannot spam a parent, and the line in `truncated`
        is what stops it being silent.
      */
      truncated.push(
        `communication_alert_log:${rule.event_key} — ${POSTGREST_MAX_ROWS}+ rows today, ` +
          `so this rule was left alone rather than risk repeating it.`,
      );
      skipped.push(`${rule.event_key}@${wanted} (log truncated)`);
      continue;
    }

    if (done.ranToday && done.ids.size === 0) {
      // Fired today with no entity attribution — a rule that announces once per
      // school rather than once per row. There is nothing to diff, so the only
      // safe reading of "a row exists" is "already done".
      skipped.push(`${rule.event_key}@${wanted} (done)`);
      continue;
    }

    const on = addDays(clock.date, rule.lead_days);
    const elevated = { schoolId: rule.school_id };
    let count = 0;

    switch (rule.event_key) {
      /*
        The three fee reminders.

        All three read the same register and differ only in which lines they
        take and what they say, which is why they sit together: a change to how
        dues are found has to land on all three or they start disagreeing about
        what a family owes.
      */
      case 'fee.due_reminder': {
        // Lines falling due on the day this rule aims at — `lead_days` ahead.
        const due = perFamily(
          (await openFeeLines(admin, rule.school_id, feeLines)).filter((line) => line.dueOn === on),
        );

        for (const family of due.filter(counting(rule.event_key, done.ids))) {
          await fireAlert('fee.due_reminder', {
            elevated,
            sweep,
            studentIds: [family.id],
            entity: { type: 'students', id: family.id },
            vars: {
              student_name: family.name,
              amount: formatCurrency(family.amount),
              due_date: family.dueOn ?? on,
            },
          });
          count += 1;
        }
        break;
      }

      case 'fee.overdue_notice': {
        /*
          Past the date and still open — so the test is against TODAY, not
          against `on`. `lead_days` shifts a lead time, and an overdue notice
          has none: the date it is about has already gone.
        */
        const late = perFamily(
          (await openFeeLines(admin, rule.school_id, feeLines)).filter(
            (line) => line.dueOn !== null && line.dueOn < clock.date,
          ),
        );

        for (const family of late.filter(counting(rule.event_key, done.ids))) {
          await fireAlert('fee.overdue_notice', {
            elevated,
            sweep,
            studentIds: [family.id],
            entity: { type: 'students', id: family.id },
            vars: {
              student_name: family.name,
              amount: formatCurrency(family.amount),
              // The earliest date they are late on — see `perFamily`.
              due_date: family.dueOn ?? clock.date,
            },
          });
          count += 1;
        }
        break;
      }

      case 'fee.instalment_due': {
        /*
          The day the term OPENS, which is not the day it is due.

          Keyed on `periodStartsOn` so this announcement and the reminder above
          cannot land on the same family on the same morning — see
          `ClassDuesLine.periodStartsOn`.
        */
        const opening = perFamily(
          (await openFeeLines(admin, rule.school_id, feeLines)).filter(
            (line) => line.periodStartsOn === on,
          ),
        );

        for (const family of opening.filter(counting(rule.event_key, done.ids))) {
          await fireAlert('fee.instalment_due', {
            elevated,
            sweep,
            studentIds: [family.id],
            entity: { type: 'students', id: family.id },
            vars: {
              student_name: family.name,
              amount: formatCurrency(family.amount),
              due_date: family.dueOn ?? on,
              // The instalment's own label. Falls back to a phrase rather than
              // an empty string: "fees are now due" still reads.
              fee_for: family.label ?? 'The next instalment',
            },
          });
          count += 1;
        }
        break;
      }

      case 'student.birthday': {
        for (const child of (await birthdaysOn(admin, 'students', rule.school_id, on)).filter(counting(rule.event_key, done.ids))) {
          await fireAlert('student.birthday', {
            elevated,
            sweep,
            studentIds: [child.id],
            entity: { type: 'students', id: child.id },
            vars: { student_name: child.name },
          });
          count += 1;
        }
        break;
      }

      case 'staff.birthday': {
        for (const person of (await birthdaysOn(admin, 'staff', rule.school_id, on)).filter(counting(rule.event_key, done.ids))) {
          await fireAlert('staff.birthday', {
            elevated,
            sweep,
            staffIds: [person.id],
            entity: { type: 'staff', id: person.id },
            vars: { staff_name: person.name },
          });
          count += 1;
        }
        break;
      }

      case 'attendance.continuous_absence': {
        /**
         * `lead_days` is read as the THRESHOLD here, not as a lead time.
         *
         * "Three days before a continuous absence" is not a thing that can be
         * said — the run either exists or it does not — and the field is the
         * only number the rule carries. Zero would mean "announce every
         * absence", which the absence alert already does, so it falls back to
         * three: the number every school that has asked for this has asked for.
         */
        const threshold = rule.lead_days > 1 ? rule.lead_days : 3;
        const runs = await continuousAbsence(admin, rule.school_id, threshold, clock.date);

        for (const run of runs.filter(counting(rule.event_key, done.ids))) {
          /**
           * The name arrives with the run now.
           *
           * This used to be a `students` read per run, inside this loop —
           * repo rule 1, in the file the rule was written for. The finder
           * joins it in SQL, where it costs nothing.
           */
          await fireAlert('attendance.continuous_absence', {
            elevated,
            sweep,
            studentIds: [run.id],
            entity: { type: 'students', id: run.id },
            vars: {
              student_name: run.name,
              days: String(run.days),
              date: clock.date,
            },
          });
          count += 1;
        }
        break;
      }

      case 'transport.document_expiry': {
        for (const document of (
          await expiringVehicleDocuments(admin, rule.school_id, on)
        ).filter(counting(rule.event_key, done.ids))) {
          await fireAlert('transport.document_expiry', {
            elevated,
            sweep,
            entity: { type: 'transport_compliance_documents', id: document.id },
            vars: {
              vehicle_number: document.vehicle,
              document_name: document.document,
              expiry_date: document.expiry,
            },
          });
          count += 1;
        }
        break;
      }

      case 'health.immunization_due': {
        for (const due of (await immunizationsDue(admin, rule.school_id, on)).filter(counting(rule.event_key, done.ids))) {
          await fireAlert('health.immunization_due', {
            elevated,
            sweep,
            studentIds: [due.studentId],
            entity: { type: 'student_immunizations', id: due.id },
            vars: {
              student_name: due.studentName,
              vaccine_name: due.vaccine,
              due_date: due.due,
            },
          });
          count += 1;
        }
        break;
      }

      case 'frontoffice.callback_due': {
        for (const call of (await callbacksDue(admin, rule.school_id, on)).filter(counting(rule.event_key, done.ids))) {
          await fireAlert('frontoffice.callback_due', {
            elevated,
            sweep,
            // Named, this reaches the person who promised the call. Absent, it
            // falls back to the rule's own audience — see `callbacksDue`.
            staffIds: call.staffId ? [call.staffId] : undefined,
            entity: { type: 'front_office_enquiries', id: call.id },
            vars: { contact_name: call.contact, reference: call.reference, date: on },
          });
          count += 1;
        }
        break;
      }

      case 'exam.marks_entry_due': {
        for (const exam of (await examsAwaitingMarks(admin, rule.school_id, on)).filter(counting(rule.event_key, done.ids))) {
          await fireAlert('exam.marks_entry_due', {
            elevated,
            sweep,
            entity: { type: 'exams', id: exam.id },
            vars: { exam_name: exam.name, due_date: exam.due },
          });
          count += 1;
        }
        break;
      }

      case 'student.document_missing': {
        for (const doc of (await studentDocumentsPending(admin, rule.school_id)).filter(counting(rule.event_key, done.ids))) {
          await fireAlert('student.document_missing', {
            elevated,
            sweep,
            studentIds: [doc.studentId],
            entity: { type: 'student_documents', id: doc.id },
            vars: { student_name: doc.studentName, document_name: doc.document },
          });
          count += 1;
        }
        break;
      }

      case 'admission.documents_pending': {
        for (const doc of (await admissionDocumentsPending(admin, rule.school_id)).filter(counting(rule.event_key, done.ids))) {
          await fireAlert('admission.documents_pending', {
            elevated,
            sweep,
            applicantIds: [doc.enquiryId],
            entity: { type: 'admission_enquiry_documents', id: doc.id },
            vars: {
              student_name: doc.studentName,
              contact_name: doc.contact,
              application_no: doc.applicationNo,
              document_name: doc.document,
            },
          });
          count += 1;
        }
        break;
      }

      case 'attendance.monthly_summary': {
        /**
         * On the first of the month, for the month that closed.
         *
         * The rule carries an hour and a lead time and nothing that says "once
         * a month", so the day is decided here — a summary swept daily would
         * send the same figures to every family thirty times. The first is also
         * the earliest date on which last month's register cannot still be
         * corrected into a different number.
         */
        if (clock.day !== 1) {
          skipped.push('attendance.monthly_summary:not-the-first');
          continue;
        }

        const month = previousMonthOf(clock.date);
        const rows = (await monthlyAttendance(admin, rule.school_id, month)).filter(counting(rule.event_key, done.ids));
        for (const row of rows) {
          await fireAlert('attendance.monthly_summary', {
            elevated,
            sweep,
            studentIds: [row.studentId],
            entity: { type: 'students', id: row.studentId },
            vars: {
              student_name: row.name,
              month,
              // "19.5", or "20" exactly as before when there were no half days.
              present_days: formatDays(row.present),
              total_days: row.total,
              percentage: row.percentage,
            },
          });
          count += 1;
        }
        break;
      }

      case 'helpdesk.ticket_overdue': {
        /**
         * Open tickets whose promised finish date has gone.
         *
         * ── `lead_days` is read as a GRACE, not as a lead ──────────────────
         * Every other scheduled alert aims at a date in the FUTURE, so
         * `lead_days` means "tell them this many days before". Nothing is ahead
         * of a missed deadline, so here it means the opposite: how long past the
         * date to wait before saying so. A school that sets 1 is asking not to be
         * told about something four hours late, which is a reasonable thing to
         * want and would otherwise be unexpressible.
         *
         * ── What is deliberately NOT counted ──────────────────────────────
         * A ticket in a queue with no service target has `resolution_due_at`
         * null, and a null date is not a missed one — a queue that promises
         * nothing cannot be late. And a ticket that has been FINISHED is
         * history: it may well have been late, and that belongs in the
         * dashboard's median, not in a message telling somebody to go and do it.
         *
         * `counting()` against today's log is what stops the same ticket being
         * reported every hour the sweeper runs.
         */
        const graceHours = Math.max(0, rule.lead_days) * 24;
        const cutoff = new Date(Date.now() - graceHours * 3600_000).toISOString();

        const { data: openStatuses } = await admin
          .from('ticket_statuses')
          .select('slug')
          .eq('school_id', rule.school_id)
          .eq('is_active', true)
          .eq('is_terminal', false);

        const live = (openStatuses ?? []).map((row) => row.slug);
        if (live.length === 0) {
          // Every status this school has is terminal, so nothing can be open.
          // Said rather than swept, because a silent zero here reads as "nothing
          // is late" when it means "this desk is misconfigured".
          skipped.push('helpdesk.ticket_overdue:no-open-statuses');
          continue;
        }

        const { data: late } = await admin
          .from('tickets')
          .select(
            `id, ticket_no, subject, assigned_to, resolution_due_at,
             queue:ticket_queues!tickets_queue_id_school_id_fkey ( name )`,
          )
          .eq('school_id', rule.school_id)
          .in('status', live)
          .not('resolution_due_at', 'is', null)
          .lt('resolution_due_at', cutoff)
          .order('resolution_due_at')
          .limit(200);

        type LateRow = {
          id: string;
          ticket_no: string;
          subject: string;
          assigned_to: string | null;
          resolution_due_at: string;
          queue: { name: string } | { name: string }[] | null;
        };

        const rows = ((late as unknown as LateRow[] | null) ?? []).filter(
          counting(rule.event_key, done.ids),
        );

        for (const row of rows) {
          const queue = Array.isArray(row.queue) ? row.queue[0] : row.queue;
          const lateBy = Date.now() - new Date(row.resolution_due_at).getTime();
          const hours = Math.round(lateBy / 3600_000);

          await fireAlert('helpdesk.ticket_overdue', {
            elevated,
            sweep,
            /*
             * The assignee, or NOBODY. An empty array is "nobody", not
             * "everybody" — an unassigned late ticket is the desk's problem
             * collectively and shows on its own Unassigned and Overdue tabs, and
             * resolving the staff audience in full would text every employee in
             * the school about one bus complaint.
             */
            staffIds: row.assigned_to ? [row.assigned_to] : [],
            entity: { type: 'tickets', id: row.id },
            link: `/helpdesk/${row.id}`,
            vars: {
              ticket_no: row.ticket_no,
              subject: row.subject,
              queue_name: queue?.name ?? '',
              overdue_by:
                hours < 48 ? `${hours} hour${hours === 1 ? '' : 's'}` : `${Math.round(hours / 24)} days`,
            },
          });
          count += 1;
        }
        break;
      }

      case 'library.due_reminder':
      case 'library.overdue_fine':
        /**
         * Sent already, by somebody else.
         *
         * `/api/library/notifications-dispatch` has owned both of these since
         * 0216 and dedupes them against `library_notification_log`'s partial
         * unique indexes. A finder here would send a second copy that the
         * library's guard cannot see, so this route deliberately does nothing
         * and says which sweeper to look at instead.
         */
        skipped.push(`${rule.event_key}:sent-by-the-library-sweeper`);
        continue;

      case 'staff.document_expiry':
        /**
         * Nothing records when a staff document expires.
         *
         * `staff.documents` is a jsonb array of `{ name, file_url, type,
         * uploaded_at }` — no expiry date, on any tenant. The alert can be
         * switched on and can never be true, and a finder that guessed at a
         * date would announce expiries nobody entered. It needs a column
         * before it needs code.
         */
        skipped.push('staff.document_expiry:no-expiry-date-is-recorded');
        continue;

      default:
        /**
         * A scheduled alert this route has no finder for yet.
         *
         * Recorded in the response rather than ignored, because "switched on
         * and never fires" is exactly the state the alerts screen exists to
         * make visible, and a silent `default:` here is how it would stay
         * invisible.
         */
        skipped.push(`${rule.event_key}:no-finder`);
        continue;
    }

    fired[rule.event_key] = (fired[rule.event_key] ?? 0) + count;
  }

  return NextResponse.json({
    school: only,
    hour,
    rules: rules?.length ?? 0,
    fired,
    skipped,
    /**
     * How much work each alert found.
     *
     * Was `dropped` — the count of families `MAX_PER_ALERT` silenced — until
     * that cap was removed with the batch senders, exactly as its own note said
     * it should be. Nothing is thrown away here now, so the figure worth
     * keeping is the size of the job rather than the size of the loss.
     * `school_runs.result` keeps it either way.
     */
    found,
    /**
     * Rows this run skipped because today's log already had them.
     *
     * The number that says the day-level idempotence is doing its job. On the
     * first sweep after `send_hour` it is zero and `found` carries the work; on
     * every later sweep that day it carries the work and `found` is zero. Both
     * being zero all day means the rule found nobody, which is a different
     * thing from the rule not running — and telling those two apart from the
     * outside was impossible before this field existed.
     */
    repeated,
    /**
     * Reads that came back at exactly the PostgREST ceiling. Empty is the
     * normal and expected state; anything here means a sweep saw part of the
     * estate and reported success.
     */
    truncated,
  });
}
