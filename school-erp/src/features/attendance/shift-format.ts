/**
 * Shift vocabulary shared by the server loaders and the browser — 0382.
 *
 * Pure, and deliberately in its own module rather than in `shifts.ts`: that one
 * is `server-only`, and a client component importing a weekday name from it
 * drags the Supabase client into the bundle and fails the build.
 */

/** 0 is Sunday, matching Postgres `extract(dow …)` so nothing has to translate. */
export const WEEKDAYS = [
  { value: 0, label: 'Sunday', short: 'Sun' },
  { value: 1, label: 'Monday', short: 'Mon' },
  { value: 2, label: 'Tuesday', short: 'Tue' },
  { value: 3, label: 'Wednesday', short: 'Wed' },
  { value: 4, label: 'Thursday', short: 'Thu' },
  { value: 5, label: 'Friday', short: 'Fri' },
  { value: 6, label: 'Saturday', short: 'Sat' },
] as const;

export function weekdayLabel(day: number | null): string {
  if (day === null) return 'Every day';
  return WEEKDAYS.find((entry) => entry.value === day)?.label ?? 'Every day';
}

/** `09:00:00` → `9:00 am`. Postgres returns seconds; nobody wants to read them. */
export function clockLabel(time: string | null): string {
  if (!time) return '—';
  const [hour, minute] = time.split(':').map(Number);
  const suffix = hour < 12 ? 'am' : 'pm';
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${String(minute).padStart(2, '0')} ${suffix}`;
}

/** `337` → `5h 37m`. The same shape the punch timeline already prints. */
export function minutesLabel(minutes: number | null): string {
  if (minutes === null) return '—';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}h` : `${hours}h ${String(rest).padStart(2, '0')}m`;
}

/**
 * What a `day_value` is called out loud.
 *
 * Null is "—" and never "0 days". The distinction is the whole reason the
 * column is nullable: a holiday and a day somebody failed to turn up for are
 * both "not a full day worked", and only one of them is anybody's fault.
 */
export function dayValueLabel(value: number | null): string {
  if (value === null) return '—';
  if (value === 1) return 'Full day';
  if (value === 0.5) return 'Half day';
  return 'No day';
}

/** Minutes between two `HH:MM` times on the same date. */
export function spanBetween(startsAt: string, endsAt: string): number {
  const toMinutes = (time: string) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  return Math.max(0, toMinutes(endsAt) - toMinutes(startsAt));
}
