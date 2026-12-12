/**
 * Today's present days, as `attendance_dashboard` reports them — 0630.
 *
 * The RPC's `today` and `staff_today` are counts per status, because the
 * screens draw them as counts: forty present, two absent. A percentage needs
 * something else on top — how many DAYS those rows add up to, a half-day status
 * counting half — and 0630 sends that beside them as `today_credit` and
 * `staff_today_credit`.
 *
 * Read through here so every dashboard falls back the same way: a response
 * without the key (an older database, or `dashboard_stats`, which has no such
 * figure) is answered with present + late, which is the same number on any day
 * that has no half days in it.
 *
 * Pure, so server pages and client renderers can both import it.
 */

type Counts = Partial<Record<string, number>>;

interface WithCredit {
  today?: Counts;
  today_credit?: number | string | null;
  staff_today?: Counts;
  staff_today_credit?: number | string | null;
}

function credit(value: number | string | null | undefined, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Children in school today as days — present and late, a half day counting half. */
export function todayPresentDays(dashboard: object | null | undefined, counts?: Counts): number {
  const d = (dashboard ?? {}) as WithCredit;
  const today = counts ?? d.today ?? {};
  return credit(d.today_credit, (today.present ?? 0) + (today.late ?? 0));
}

/** The staffroom in work today as days — a half day, by status or by shift rule, counting half. */
export function staffTodayPresentDays(dashboard: object | null | undefined, counts?: Counts): number {
  const d = (dashboard ?? {}) as WithCredit;
  const today = counts ?? d.staff_today ?? {};
  return credit(d.staff_today_credit, today.present ?? 0);
}
