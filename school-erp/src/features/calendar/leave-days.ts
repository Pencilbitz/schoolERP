import { eachDayOfInterval, format, parseISO } from 'date-fns';

import type { CalendarSeries } from '@/features/calendar/queries';
import type { Occurrence } from '@/features/calendar/recurrence';
import { formatDate } from '@/lib/format';

/**
 * Leave, working-day events, and the rule that keeps them apart.
 *
 * Leave is a calendar entry with `closes_school` on. It is for the whole school
 * when it names nobody, or for the classes (and departments) it names: Grade 10
 * on study leave while everyone else is in.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 * Leave and a working-day event may not land on the same people on the same
 * day. Whichever comes second is refused:
 *
 *  * a working-day event on a day its classes are on leave — the sports day
 *    on Diwali, or Class 1's exam on Class 1's leave day;
 *  * leave on a day its classes already have a working-day event — Diwali
 *    declared over a PTM that is already on the calendar. The PTM has to be
 *    moved or deleted first; leave never silently sits on top of it.
 *
 * "The same people" is literal. Leave for Class 1 does not stop an event for
 * Class 2, and an event for Class 2 does not stop leave for Class 1. Whole
 * school meets everybody, so whole-school leave stops every event that day and
 * a whole-school event stops every leave.
 *
 * Leave over leave is fine (a vacation that swallows a holiday), and so are two
 * events on one day.
 *
 * A repeating working-day event keeps its other dates: the weekly assembly is
 * not held on the Monday that is Diwali, and that one date is left out rather
 * than the whole term refused. Leave never skips — it is refused, with the
 * events named, because a closure missing a day is a school open by mistake.
 *
 * Client-safe on purpose. The form uses it to hide classes on leave and to lock
 * itself to Leave, the import preview to mark rows, and the server actions to
 * refuse the write — one rule, three callers.
 */

/** Who an entry is for. Both empty: the whole school. */
export interface Audience {
  classIds: readonly string[];
  departmentIds: readonly string[];
}

/** One date range on the calendar, as far as the rule needs it. */
export interface CalendarSpan extends Audience {
  name: string;
  start_date: string;
  end_date: string;
  /** `closes_school`: leave, rather than a working-day event. */
  leave: boolean;
  /** The series it belongs to, so an edited entry never clashes with itself. */
  seriesId?: string;
  /** The row itself — what a removal deletes or narrows. */
  id?: string;
}

/** An entry in the way, and the first day it is. */
export interface Clash {
  date: string;
  span: CalendarSpan;
}

/** Class and department names, for sentences that name them. */
export interface NameBook {
  classes: ReadonlyMap<string, string>;
  departments: ReadonlyMap<string, string>;
}

export const WHOLE_SCHOOL: Audience = { classIds: [], departmentIds: [] };

export const isWholeSchool = (audience: Audience): boolean =>
  audience.classIds.length === 0 && audience.departmentIds.length === 0;

/** Do two audiences share anybody? The whole school shares everybody. */
export function audiencesMeet(a: Audience, b: Audience): boolean {
  if (isWholeSchool(a) || isWholeSchool(b)) return true;
  return (
    a.classIds.some((id) => b.classIds.includes(id)) ||
    a.departmentIds.some((id) => b.departmentIds.includes(id))
  );
}

/** Who two meeting audiences have in common: the narrower side, or the overlap. */
export function sharedAudience(a: Audience, b: Audience): Audience {
  if (isWholeSchool(a)) return b;
  if (isWholeSchool(b)) return a;
  return {
    classIds: a.classIds.filter((id) => b.classIds.includes(id)),
    departmentIds: a.departmentIds.filter((id) => b.departmentIds.includes(id)),
  };
}

/** Every date on the calendar, leave and working-day events alike. */
export function spansOf(series: readonly CalendarSeries[]): CalendarSpan[] {
  return series.flatMap((row) =>
    row.occurrences.map((occurrence) => ({
      name: row.name,
      start_date: occurrence.start_date,
      end_date: occurrence.end_date,
      leave: occurrence.closes_school,
      classIds: occurrence.classIds,
      departmentIds: occurrence.departmentIds,
      seriesId: row.id,
      id: occurrence.id,
    })),
  );
}

/**
 * The entries overlapping `[start, end]`, earliest first, whoever they are for.
 *
 * ISO dates compare correctly as strings, which is why nothing here parses.
 */
export function overlapping(start: string, end: string, spans: readonly CalendarSpan[]): Clash[] {
  const found: Clash[] = [];
  for (const span of spans) {
    if (span.start_date > end || span.end_date < start) continue;
    found.push({ date: span.start_date > start ? span.start_date : start, span });
  }
  return found.sort((a, b) => a.date.localeCompare(b.date));
}

/** What stands in the way of an entry on `[start, end]`: the other kind, for the same people. */
export function obstacles(
  entry: Audience & { leave: boolean },
  start: string,
  end: string,
  spans: readonly CalendarSpan[],
): Clash[] {
  return overlapping(
    start,
    end,
    spans.filter((span) => span.leave !== entry.leave),
  ).filter((clash) => audiencesMeet(clash.span, entry));
}

/** The first whole-school leave on `[start, end]`: a day only more leave may go on. */
export function schoolLeaveOn(
  start: string,
  end: string,
  spans: readonly CalendarSpan[],
): Clash | null {
  return overlapping(start, end, spans.filter((span) => span.leave && isWholeSchool(span)))[0] ?? null;
}

/** Clashes sorted by who they concern: the whole school, each class, each department. */
export function byAudience(clashes: readonly Clash[]): {
  wholeSchool: Clash[];
  classes: Map<string, Clash>;
  departments: Map<string, Clash>;
} {
  const wholeSchool: Clash[] = [];
  const classes = new Map<string, Clash>();
  const departments = new Map<string, Clash>();
  for (const clash of clashes) {
    if (isWholeSchool(clash.span)) {
      wholeSchool.push(clash);
      continue;
    }
    for (const id of clash.span.classIds) if (!classes.has(id)) classes.set(id, clash);
    for (const id of clash.span.departmentIds) if (!departments.has(id)) departments.set(id, clash);
  }
  return { wholeSchool, classes, departments };
}

/** What happens to an entry: written (less any dates left out), or refused and why. */
export type Verdict<T extends Occurrence> =
  | { kind: 'ok'; kept: T[]; skipped: (T & { clash: Clash })[] }
  /** Leave over working-day events: refused, every event named. */
  | { kind: 'events-in-the-way'; clashes: Clash[] }
  /** A working-day event on leave that cannot drop the date: refused. */
  | { kind: 'on-leave'; clash: Clash };

/**
 * The rule, applied to every date an entry would land on.
 *
 * `spans` is what is already on the calendar, less the entry itself when it is
 * being edited.
 */
export function judgeEntry<T extends Occurrence>(
  entry: Audience & { leave: boolean; repeats: boolean },
  occurrences: readonly T[],
  spans: readonly CalendarSpan[],
): Verdict<T> {
  if (entry.leave) {
    const seen = new Set<string>();
    const clashes: Clash[] = [];
    for (const occurrence of occurrences) {
      for (const clash of obstacles(entry, occurrence.start_date, occurrence.end_date, spans)) {
        const key = `${clash.span.seriesId ?? clash.span.name}|${clash.span.start_date}`;
        if (seen.has(key)) continue;
        seen.add(key);
        clashes.push(clash);
      }
    }
    if (clashes.length > 0) {
      return { kind: 'events-in-the-way', clashes: clashes.sort((a, b) => a.date.localeCompare(b.date)) };
    }
    return { kind: 'ok', kept: [...occurrences], skipped: [] };
  }

  const kept: T[] = [];
  const skipped: (T & { clash: Clash })[] = [];
  for (const occurrence of occurrences) {
    const [clash] = obstacles(entry, occurrence.start_date, occurrence.end_date, spans);
    if (clash) skipped.push({ ...occurrence, clash });
    else kept.push(occurrence);
  }

  if (skipped.length === 0) return { kind: 'ok', kept, skipped };
  if (!entry.repeats || kept.length === 0) return { kind: 'on-leave', clash: skipped[0].clash };
  return { kind: 'ok', kept, skipped };
}

/** Does `outer` include everybody in `inner`? The whole school includes everyone. */
export function covers(outer: Audience, inner: Audience): boolean {
  if (isWholeSchool(outer)) return true;
  if (isWholeSchool(inner)) return false;
  return (
    inner.classIds.every((id) => outer.classIds.includes(id)) &&
    inner.departmentIds.every((id) => outer.departmentIds.includes(id))
  );
}

/**
 * What "remove these events from the leave dates" does to each one.
 *
 *  * `delete` — the event is only for people the leave covers: that date goes.
 *  * `narrow` — the event is also for others: the classes on leave are taken
 *    off it on that date, and it stays for everybody else. The date becomes an
 *    entry of its own, so editing the rest of a repeating event never puts
 *    them back.
 *  * `manual` — the event runs past the leave's dates (a sports week with
 *    one day of leave in it). Cutting it in pieces is a decision about the
 *    event, not about the leave, so it is left for a person to change.
 */
export type Removal =
  | { kind: 'delete'; clash: Clash }
  | { kind: 'narrow'; clash: Clash; drop: Audience }
  | { kind: 'manual'; clash: Clash };

export function planRemovals(
  leave: Audience,
  occurrences: readonly Occurrence[],
  clashes: readonly Clash[],
): Removal[] {
  return clashes.map((clash) => {
    const inside = occurrences.some(
      (occurrence) =>
        occurrence.start_date <= clash.span.start_date && clash.span.end_date <= occurrence.end_date,
    );
    if (!inside || !clash.span.id) return { kind: 'manual', clash };
    if (covers(leave, clash.span)) return { kind: 'delete', clash };
    return { kind: 'narrow', clash, drop: sharedAudience(clash.span, leave) };
  });
}

/** What a removal will do, in the words the list beside it uses. */
export function removalLabel(removal: Removal, names?: NameBook): string {
  if (removal.kind === 'delete') return 'Removed from this date';
  if (removal.kind === 'manual') return 'Runs past the leave dates — change it yourself';
  return `${describeWho(removal.drop, names).text} taken off; stays for the rest`;
}

/** "Class 1", "Class 1 and Class 2", "Class 1, Class 2 and 3 more". */
export function describeWho(audience: Audience, names?: NameBook): { text: string; count: number } {
  const known = [
    ...audience.classIds.map((id) => names?.classes.get(id)),
    ...audience.departmentIds.map((id) => names?.departments.get(id)),
  ].filter((name): name is string => Boolean(name));
  const count = audience.classIds.length + audience.departmentIds.length;

  // Ids from another year's classes, or a server path with no names to hand.
  if (known.length === 0) {
    return count === 1 ? { text: 'A class', count: 1 } : { text: 'Some classes', count: 2 };
  }
  const unnamed = count - known.length;
  const shown = known.slice(0, 3);
  const more = known.length - shown.length + unnamed;
  if (more > 0) return { text: `${shown.join(', ')} and ${more} more`, count };
  if (shown.length === 1) return { text: shown[0], count };
  return { text: `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`, count };
}

/** "Sports Day (06 Feb), PTM (07 Feb) and 2 more". */
export function listEvents(clashes: readonly Clash[]): string {
  const shown = clashes
    .slice(0, 3)
    .map((clash) => `${clash.span.name} (${formatDate(clash.date, 'dd MMM')})`);
  if (clashes.length > 3) return `${shown.join(', ')} and ${clashes.length - 3} more`;
  if (shown.length === 1) return shown[0];
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
}

/**
 * The sentence a working-day event on leave is refused with. Same words on
 * every path.
 */
export function leaveRefusal(clash: Clash, entry: Audience = WHOLE_SCHOOL, names?: NameBook): string {
  const { span, date } = clash;
  if (isWholeSchool(span)) {
    return `${formatDate(date)} is already a leave day (${span.name}). Only leave can be added on a leave day. Pick other dates, or add this as leave.`;
  }

  const who = describeWho(sharedAudience(span, entry), names);
  const are = who.count === 1 ? 'is' : 'are';
  if (isWholeSchool(entry)) {
    return `${who.text} ${are} on leave on ${formatDate(date)} (${span.name}), so this cannot be for the whole school. Tick only the classes it is for, or pick other dates.`;
  }
  return `${who.text} ${are} on leave on ${formatDate(date)} (${span.name}). Take ${who.count === 1 ? 'it' : 'them'} off this event, or pick other dates.`;
}

/** The sentence leave over working-day events is refused with. */
export function eventsRefusal(clashes: readonly Clash[], entry: Audience = WHOLE_SCHOOL): string {
  const one = clashes.length === 1;
  const it = one ? 'it' : 'them';
  const whole = isWholeSchool(entry);
  return `${listEvents(clashes)} ${one ? 'is a working-day event' : 'are working-day events'} on these dates${whole ? '' : ' for the same classes'}. Leave cannot be added over ${it}: move or delete ${it} first, or pick other dates${whole ? '' : ' or classes'}.`;
}

/** The refusal for a verdict that is not `ok`; null when it is. */
export function refusalOf(
  verdict: Verdict<Occurrence>,
  entry: Audience,
  names?: NameBook,
): string | null {
  if (verdict.kind === 'events-in-the-way') return eventsRefusal(verdict.clashes, entry);
  if (verdict.kind === 'on-leave') return leaveRefusal(verdict.clash, entry, names);
  return null;
}

/** Whole-school leave by day, for painting a month: `yyyy-MM-dd` → the leave's name. */
export function leaveDayMap(spans: readonly CalendarSpan[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const span of spans) {
    if (!span.leave || !isWholeSchool(span) || span.end_date < span.start_date) continue;
    for (const iso of daysOf(span)) if (!map.has(iso)) map.set(iso, span.name);
  }
  return map;
}

/** Every entry by day: `yyyy-MM-dd` → what is on that day, leave and events. */
export function spansByDay(spans: readonly CalendarSpan[]): Map<string, CalendarSpan[]> {
  const map = new Map<string, CalendarSpan[]>();
  for (const span of spans) {
    if (span.end_date < span.start_date) continue;
    for (const iso of daysOf(span)) {
      const bucket = map.get(iso);
      if (bucket) bucket.push(span);
      else map.set(iso, [span]);
    }
  }
  return map;
}

function daysOf(span: CalendarSpan): string[] {
  return eachDayOfInterval({ start: parseISO(span.start_date), end: parseISO(span.end_date) }).map(
    (day) => format(day, 'yyyy-MM-dd'),
  );
}

/** "2 dates fall on leave and are left out: 20 Oct (Diwali), 25 Dec (Christmas)". */
export function skippedSummary(blocked: readonly { clash: Clash }[]): string {
  const shown = blocked
    .slice(0, 3)
    .map((entry) => `${formatDate(entry.clash.date, 'dd MMM')} (${entry.clash.span.name})`)
    .join(', ');
  const more = blocked.length > 3 ? ` and ${blocked.length - 3} more` : '';
  return `${blocked.length} ${blocked.length === 1 ? 'date falls on leave and is' : 'dates fall on leave and are'} left out: ${shown}${more}.`;
}

/** Names from the lookups the screens already hold. */
export function nameBookOf(lookups: {
  classes: readonly { id: string; name: string }[];
  departments: readonly { id: string; name: string }[];
}): NameBook {
  return {
    classes: new Map(lookups.classes.map((row) => [row.id, row.name])),
    departments: new Map(lookups.departments.map((row) => [row.id, row.name])),
  };
}
