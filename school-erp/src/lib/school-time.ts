/**
 * Where a school's day starts and stops.
 *
 * Lives in `lib` rather than under `features/fees` — where it started, because
 * the Day Book needed it first — since attendance, library, admission and the
 * Excel writer all ask the same question now, and a feature importing another
 * feature to find out when today ends is how a cycle begins.
 *
 * ── Why this is one module and not a constant in two ───────────────────────
 * The Day Book has always counted a day from midnight to midnight in the
 * school's own timezone rather than the server's: a payment taken at seven in
 * the evening belongs to the evening it was taken, and a UTC boundary would
 * close the day at half past five in the morning and post that cash to
 * tomorrow.
 *
 * The reports read the same receipts and must answer the same way. Two copies
 * of this arithmetic is how a school ends up with a Day Book saying ₹48,000 for
 * the 14th and a monthly report saying ₹46,500 — both correct by their own
 * rules, and impossible to reconcile without reading the source.
 *
 * ── Why the offset is hard-coded ───────────────────────────────────────────
 * There is no timezone column on `schools`, and inventing one here would be a
 * schema decision made sideways. Every screen that uses this says IST on its
 * face so nobody has to guess. An international deployment is the moment to add
 * the column — and this comment is the note that says where to look.
 */

/** The timezone Indian schools actually work in. */
export const SCHOOL_OFFSET = '+05:30';

/**
 * The same offset in milliseconds, for the callers doing arithmetic on an
 * instant rather than building a Postgres literal — chiefly the Excel export,
 * which has to shift a timestamp onto the school's wall clock because a
 * spreadsheet cell has no timezone of its own.
 */
export const SCHOOL_OFFSET_MS = 5.5 * 3600 * 1000;

/**
 * A moment as the school's wall clock shows it: `09:42 am`.
 *
 * For text that leaves the building — an SMS, an alert — where the reader has
 * no timezone to correct by. `toLocaleTimeString` without a `timeZone` answers
 * in the SERVER's zone, and Vercel runs UTC: a visitor who arrived at 10:30
 * was announced as arriving at 05:00.
 */
export function schoolClockTime(instant: Date | string): string {
  return new Date(instant).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * Today, in the school's timezone.
 *
 * Lives in a loader rather than a component because reading the clock during a
 * render is impure — the same props would produce different output on two
 * consecutive renders, and the React compiler refuses to optimise a component
 * that does it.
 */
export function schoolToday(): string {
  return new Date(Date.now() + SCHOOL_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * The current instant, in epoch milliseconds.
 *
 * ── Why a one-line wrapper earns its place ─────────────────────────────────
 * Here for the same reason `schoolToday` is: a component that reads the clock
 * during its own render is impure — the same props produce different output on
 * two consecutive renders — and `react-hooks/purity` refuses it. A loader may.
 *
 * No offset. `SCHOOL_OFFSET_MS` exists to put a WALL CLOCK date or hour on the
 * school's calendar; an instant compared against a `timestamptz` must not be
 * shifted, or every deadline in the system reads five and a half hours out. Use
 * this for "is this overdue", and `schoolToday` for "what is today's date".
 *
 * Read ONCE per page and passed down, so every row of a list is measured against
 * the same millisecond — a list where one row says "4h left" and the next says
 * "3h left" about the same deadline is a list nobody trusts twice.
 */
export function nowMs(): number {
  return Date.now();
}

/**
 * The hour of the school's wall clock, 0–23.
 *
 * Here rather than in the dashboard that greets somebody with it, for the same
 * reason `schoolToday` is: a component that reads the clock during its own
 * render is impure, and lint refuses it. A server on UTC also wishes an Indian
 * school good evening at half past ten in the morning, which is what the offset
 * is correcting.
 */
export function schoolHour(): number {
  return new Date(Date.now() + SCHOOL_OFFSET_MS).getUTCHours();
}

export interface DayRange {
  /** The resolved dates, so a screen shows what was queried, not what it hoped. */
  from: string;
  to: string;
  /** Inclusive lower bound, as a timestamptz literal Postgres compares properly. */
  startsAt: string;
  /**
   * Exclusive upper bound: the start of the day AFTER `to`.
   *
   * `to` covers its whole day, so the bound cannot be 23:59:59 — a payment at
   * 23:59:40 is not tomorrow's, and neither is one at 23:59:59.4.
   */
  endsBefore: string;
}

export function dayRange(requestedFrom?: string | null, requestedTo?: string | null): DayRange {
  const from = requestedFrom || schoolToday();
  const to = requestedTo || from;

  const next = new Date(`${to}T00:00:00${SCHOOL_OFFSET}`);
  next.setUTCDate(next.getUTCDate() + 1);

  return {
    from,
    to,
    startsAt: `${from}T00:00:00${SCHOOL_OFFSET}`,
    endsBefore: next.toISOString(),
  };
}

/** The first day of the month `date` falls in, in the school's timezone. */
export function startOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/**
 * The day after a 'YYYY-MM-DD', as another 'YYYY-MM-DD'.
 *
 * Exists because "the last day they attended" and "the day they come off the
 * roll" are one apart, and both the dialog that asks for the first and the
 * action that records it have to name the second. Computed in UTC deliberately:
 * the input carries no time, so a local-midnight `new Date('2026-04-15')` on a
 * machine west of Greenwich would land on the 14th and this would answer the
 * 15th — the very day the caller is trying to move past.
 */
export function dayAfter(date: string): string {
  const at = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(at)) return date;
  return new Date(at + 86_400_000).toISOString().slice(0, 10);
}

/**
 * The same instant, re-pointed so that reading its LOCAL fields gives the
 * school's wall clock.
 *
 * ── The defect this exists for ─────────────────────────────────────────────
 * `formatDate`/`formatDateTime` in `lib/format.ts` are date-fns `format`, which
 * reads a Date's local fields — i.e. the RUNTIME's timezone. Nothing in this
 * deployment sets TZ, so a developer's machine renders a `timestamptz` in IST
 * and a Vercel function renders the same row in UTC. A fee reminder sent at
 * 8:52 am IST read "3:22 AM" on the parent portal's message detail page, and
 * anything sent between 18:30 and 23:59 IST was dated a DAY earlier there —
 * while the client-rendered list beside it, resolving in the browser, said the
 * right thing. The two halves of one screen disagreed about when the school had
 * texted, which is the single fact that screen exists to settle.
 *
 * The notices page had already met this and fixed it locally by pinning
 * `{ timeZone: 'Asia/Kolkata' }` on an `Intl` call. That cannot be lifted into
 * `format.ts`, because its callers pass arbitrary date-fns PATTERNS
 * ('EEEE, d MMMM yyyy', the school's own `date_format` setting) and `Intl` has
 * no patterns. So instead of changing how the fields are read, this moves the
 * fields: shift the instant by the school's offset, then undo the runtime's own
 * offset, and every date-fns pattern in the codebase prints IST unchanged.
 *
 * ── Why the runtime offset is read and not assumed ─────────────────────────
 * `+ SCHOOL_OFFSET_MS` alone is only correct on a UTC runtime; on a developer's
 * IST machine it would add five and a half hours twice. `getTimezoneOffset()`
 * is minutes WEST of UTC, so adding it cancels whatever zone the runtime is in
 * and the result is the same on every host — which is the whole point.
 *
 * It is read at the original instant. A runtime sitting exactly on its own DST
 * transition could therefore be an hour out for that one instant; IST has no
 * DST, Vercel runs UTC and development runs IST, so no deployment of this is
 * affected, and correcting it would mean iterating to a fixed point for a case
 * that cannot arise here.
 *
 * Use this ONLY to render. The returned Date is a lie about the instant — its
 * epoch value has been moved — so it must never be stored, sent to Postgres or
 * compared against another timestamp.
 */
export function onSchoolClock(instant: Date): Date {
  return new Date(instant.getTime() + SCHOOL_OFFSET_MS + instant.getTimezoneOffset() * 60_000);
}
