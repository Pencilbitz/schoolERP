/**
 * The school's own clock, for the portal pages a SERVER renders.
 *
 * ── The defect this exists to stop ─────────────────────────────────────────
 * `formatDateTime` in `lib/format.ts` is date-fns `format`, which resolves a
 * `timestamptz` in the RUNTIME's zone. Nothing in this deployment sets `TZ`, so
 * the same instant reads one way on a developer's machine (IST) and another on
 * Vercel (UTC): a fee reminder sent at 8:52 am IST printed as "3:22 AM" on the
 * message detail page, and anything sent between 18:30 and 23:59 IST was dated
 * a DAY earlier there. The list beside it is a client component, so it resolved
 * in the family's own browser and said 8:52 am — the two halves of one screen
 * disagreeing about the single fact the screen exists to settle.
 *
 * The notice board (`/parent/notices`, `/my/notices`) had the same bug and
 * fixed it the same way, by pinning the zone. This is that fix, named and in
 * one place, because three portal screens now ask the question.
 *
 * ── Why a wall clock and not the viewer's clock ────────────────────────────
 * Because the answer is a claim about the SCHOOL's day. "The school texted you
 * on the 15th at 8:52 am" is read out to an office that keeps IST hours, and a
 * parent reading it from Dubai needs the same sentence the clerk sees, not a
 * conversion of it. The phone's Messages screen prints the device's local time,
 * which agrees with this everywhere the product is deployed.
 *
 * ── Why the parts are assembled by hand ───────────────────────────────────
 * To match `formatDateTime`'s shape exactly — "15 Oct 2026, 8:52 AM" — so a
 * page can be converted one call at a time without the dates visibly changing
 * format. `toLocaleString` differs between ICU builds on the separator and on
 * whether the meridiem is capitalised; `formatToParts` does not.
 */

/**
 * Hard-coded, like every other caller of this zone in the codebase.
 *
 * `lib/school-time.ts` holds the same decision as a `+05:30` offset and says
 * where to look when an international deployment makes a timezone column
 * necessary. This is the IANA name of that offset, no second decision.
 */
export const SCHOOL_TIMEZONE = 'Asia/Kolkata';

/*
  `en-US` for the number shapes, not for the order — the order is assembled
  below. It is the locale that gives "8" rather than "08" for the hour and an
  upper-case "AM", which is what `dd MMM yyyy, h:mm a` produces.
*/
const SCHOOL_CLOCK = new Intl.DateTimeFormat('en-US', {
  timeZone: SCHOOL_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

/** An instant on the school's wall clock — "15 Oct 2026, 8:52 AM". */
export function formatSchoolDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const at = Date.parse(value);
  if (Number.isNaN(at)) return '—';

  const parts = new Map(
    SCHOOL_CLOCK.formatToParts(new Date(at)).map((part) => [part.type, part.value]),
  );

  const day = parts.get('day') ?? '';
  const month = parts.get('month') ?? '';
  const year = parts.get('year') ?? '';
  const hour = parts.get('hour') ?? '';
  const minute = parts.get('minute') ?? '';
  // Some ICU builds spell it "a.m."; the pattern this replaces said "AM".
  const period = (parts.get('dayPeriod') ?? '').replace(/\./g, '').toUpperCase();

  return `${day} ${month} ${year}, ${hour}:${minute} ${period}`;
}
