/**
 * Academic years follow one another with no gap.
 *
 * The day after one year ends is the day the next one starts. A gap is a run of
 * days that belongs to no year at all: attendance marked on them, a receipt
 * dated on them or an admission taken on them has no session to be filed under,
 * and every report that slices by year quietly loses it. The database already
 * refuses overlap (`academic_sessions_no_overlap`, 0002); this is the other
 * half, which is a rule across rows and so lives with the action, not a
 * constraint.
 *
 * ── Why an edit carries its neighbour ──────────────────────────────────────
 * Two years that touch share one boundary. Refusing gaps on its own would make
 * that boundary impossible to move: pull 2025-2026's end back and a gap opens;
 * push 2026-2027's start back first and it overlaps. So when an edit moves a
 * date that a neighbouring year touches, the neighbour's edge moves with it,
 * and the dialog says so before anything is saved.
 *
 * ── What is left alone ─────────────────────────────────────────────────────
 * Undated sessions take no part. They cannot overlap anything, and a school
 * that has never dated a year has nothing to follow on from. Dates are checked
 * only on the side that changed, so renaming a year, or activating one, never
 * fails because of a gap someone left before this rule existed.
 *
 * Pure, with no server imports, so the dialog previews exactly what the server
 * action will decide.
 */
import { addDays, addYears, format, parseISO } from 'date-fns';

import { formatDate } from '@/lib/format';

export interface SessionSpan {
  id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
}

export interface SessionDates {
  start_date: string | null;
  end_date: string | null;
}

type DateField = 'start_date' | 'end_date';
type DatedSpan = SessionSpan & { start_date: string; end_date: string };

/** A neighbouring year's edge that moves with this one, so the two stay joined. */
export interface CarriedEdge {
  id: string;
  name: string;
  field: DateField;
  from: string;
  to: string;
}

export interface SessionPlacement {
  /** Keyed like the form. Empty when the dates are acceptable. */
  errors: Partial<Record<DateField, string>>;
  /** Neighbours whose edge moves with this edit. Always empty on a create. */
  carried: CarriedEdge[];
}

/** A `yyyy-MM-dd` date moved by whole calendar days. */
export function shiftDay(value: string, days: number): string {
  return format(addDays(parseISO(value), days), 'yyyy-MM-dd');
}

function isDated(row: SessionSpan): row is DatedSpan {
  return row.start_date !== null && row.end_date !== null;
}

function overlaps(a: DatedSpan, start: string, end: string): boolean {
  return a.start_date <= end && start <= a.end_date;
}

function span(row: DatedSpan): string {
  return `${formatDate(row.start_date)} – ${formatDate(row.end_date)}`;
}

/**
 * Where a session with these dates may go.
 *
 * `current` is the stored row when editing and null when creating. `sessions`
 * may include it; it is taken out by id.
 */
export function placeSession(
  dates: SessionDates,
  sessions: SessionSpan[],
  current: SessionSpan | null = null,
): SessionPlacement {
  const errors: SessionPlacement['errors'] = {};
  const carried: CarriedEdge[] = [];
  const others = sessions.filter((row) => row.id !== current?.id).filter(isDated);

  // Nothing dated to follow on from, so nothing to join to or overlap.
  if (others.length === 0) return { errors, carried };

  const startTouched = current === null || dates.start_date !== current.start_date;
  const endTouched = current === null || dates.end_date !== current.end_date;
  if (!startTouched && !endTouched) return { errors, carried };

  const { start_date: start, end_date: end } = dates;
  if (!start || !end) {
    const last = others.reduce((a, b) => (b.end_date > a.end_date ? b : a));
    if (!start) {
      errors.start_date =
        current === null
          ? `Required. It is ${formatDate(shiftDay(last.end_date, 1))}, the day after ${last.name} ends.`
          : 'Required, so this year stays joined to the years either side of it.';
    }
    if (!end) errors.end_date = 'Required, so the next year can start the day after this one ends.';
    return { errors, carried };
  }

  // The neighbours that touch the stored dates move with them.
  let neighbours: DatedSpan[] = others;
  if (current && isDated(current)) {
    const touchingBefore = shiftDay(current.start_date, -1);
    const touchingAfter = shiftDay(current.end_date, 1);

    neighbours = others.map((row) => {
      if (startTouched && row.end_date === touchingBefore) {
        const to = shiftDay(start, -1);
        carried.push({ id: row.id, name: row.name, field: 'end_date', from: row.end_date, to });
        return { ...row, end_date: to };
      }
      if (endTouched && row.start_date === touchingAfter) {
        const to = shiftDay(end, 1);
        carried.push({ id: row.id, name: row.name, field: 'start_date', from: row.start_date, to });
        return { ...row, start_date: to };
      }
      return row;
    });

    for (const edge of carried) {
      const moved = neighbours.find((row) => row.id === edge.id)!;
      if (moved.start_date <= moved.end_date) continue;
      if (edge.field === 'end_date') {
        errors.start_date = `${edge.name} starts ${formatDate(moved.start_date)}, so this year has to start after that.`;
      } else {
        errors.end_date = `${edge.name} ends ${formatDate(moved.end_date)}, so this year has to end before that.`;
      }
    }
    if (errors.start_date || errors.end_date) return { errors, carried: [] };
  }

  const clash = neighbours.find((row) => overlaps(row, start, end));
  if (clash) {
    const message = `Overlaps ${clash.name} (${span(clash)}).`;
    return { errors: { start_date: message, end_date: message }, carried: [] };
  }

  // A carried edge must not run into a year further along.
  for (const edge of carried) {
    const moved = neighbours.find((row) => row.id === edge.id)!;
    const hit = neighbours.find(
      (row) => row.id !== moved.id && overlaps(row, moved.start_date, moved.end_date),
    );
    if (hit) {
      const field: DateField = edge.field === 'end_date' ? 'start_date' : 'end_date';
      errors[field] = `That would carry ${edge.name} over ${hit.name} (${span(hit)}).`;
      return { errors, carried: [] };
    }
  }

  const before = neighbours
    .filter((row) => row.end_date < start)
    .reduce<DatedSpan | null>((a, b) => (a === null || b.end_date > a.end_date ? b : a), null);
  const after = neighbours
    .filter((row) => row.start_date > end)
    .reduce<DatedSpan | null>((a, b) => (a === null || b.start_date < a.start_date ? b : a), null);

  if (startTouched && before) {
    const expected = shiftDay(before.end_date, 1);
    if (start !== expected) {
      errors.start_date = `Must be ${formatDate(expected)}, the day after ${before.name} ends, so no day falls between two academic years.`;
    }
  }
  if (endTouched && after) {
    const expected = shiftDay(after.start_date, -1);
    if (end !== expected) {
      errors.end_date = `Must be ${formatDate(expected)}, the day before ${after.name} starts, so no day falls between two academic years.`;
    }
  }

  return errors.start_date || errors.end_date ? { errors, carried: [] } : { errors, carried };
}

/**
 * The year after the last one, ready to fill a new-session form.
 *
 * It starts the day after the latest dated year ends and runs one calendar
 * year. The name follows the last one's own style when it reads as a year
 * pair, "2025-2026" giving "2026-2027" and "2025-26" giving "2026-27", and
 * falls back to the years in the dates. Null when no year is dated yet.
 */
export function nextSessionDraft(
  sessions: SessionSpan[],
): { name: string; start_date: string; end_date: string; follows: string } | null {
  const dated = sessions.filter(isDated);
  if (dated.length === 0) return null;

  const last = dated.reduce((a, b) => (b.end_date > a.end_date ? b : a));
  const start = shiftDay(last.end_date, 1);
  const end = format(addDays(addYears(parseISO(start), 1), -1), 'yyyy-MM-dd');

  const taken = new Set(sessions.map((row) => row.name.trim().toLowerCase()));
  const name = nextName(last.name, start, end);

  return {
    name: taken.has(name.toLowerCase()) ? '' : name,
    start_date: start,
    end_date: end,
    follows: last.name,
  };
}

function nextName(previous: string, start: string, end: string): string {
  const pair = /^(\d{4})(\s*[-–/]\s*)(\d{2}|\d{4})$/.exec(previous.trim());
  if (pair) {
    const [, first, joint, second] = pair;
    const next =
      second.length === 4
        ? String(Number(second) + 1)
        : String((Number(second) + 1) % 100).padStart(2, '0');
    return `${Number(first) + 1}${joint}${next}`;
  }
  if (/^\d{4}$/.test(previous.trim())) return String(Number(previous.trim()) + 1);

  const from = start.slice(0, 4);
  const to = end.slice(0, 4);
  return from === to ? from : `${from}-${to}`;
}
