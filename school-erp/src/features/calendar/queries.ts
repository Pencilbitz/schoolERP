import 'server-only';

import { cache } from 'react';

import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';
import type { HolidayRecurrence, HolidayRow, HolidayType } from '@/types/database';

/**
 * Readers for the school calendar.
 *
 * RLS scopes every query to the tenant. What these add is the shape the screens
 * actually want, which is not the row shape: a repeating event is many rows and
 * one thing, and every screen that shows it — the grid, the list, the portal —
 * would otherwise have to regroup it, four times, identically.
 */

/** One row of `holidays`, with the audience it was given. */
export interface CalendarEvent extends HolidayRow {
  classIds: string[];
  departmentIds: string[];
}

/**
 * A repeating event and all of its dates, or a one-off and its single date.
 *
 * `id` is the FIRST occurrence's id, which is also the row that carries the
 * rule — so editing a series and editing a one-off are the same call with the
 * same id, and no screen needs to know which it is holding.
 */
export interface CalendarSeries {
  id: string;
  name: string;
  holidayType: HolidayType;
  color: string;
  closesSchool: boolean;
  isSchoolWide: boolean;
  recurrence: HolidayRecurrence;
  recurrenceUntil: string | null;
  academicSessionId: string | null;
  description: string | null;
  classIds: string[];
  departmentIds: string[];
  /** Every date this event lands on, earliest first. Never empty. */
  occurrences: CalendarEvent[];
  /** The first and last date across the whole series. */
  startsOn: string;
  endsOn: string;
}

export interface CalendarLookups {
  classes: { id: string; name: string }[];
  departments: { id: string; name: string }[];
  sessions: { id: string; name: string }[];
  /** The year the sidebar is on — the default a new event is filed under. */
  currentSessionId: string | null;
}

const SELECT = '*, holiday_classes(class_id), holiday_departments(department_id)';

interface JoinedRow extends HolidayRow {
  holiday_classes: { class_id: string }[] | null;
  holiday_departments: { department_id: string }[] | null;
}

const toEvent = (row: JoinedRow): CalendarEvent => ({
  ...row,
  classIds: (row.holiday_classes ?? []).map((join) => join.class_id),
  departmentIds: (row.holiday_departments ?? []).map((join) => join.department_id),
});

/**
 * Every calendar row, flat.
 *
 * The grid wants this — it paints dates, and an occurrence is a date. The list
 * wants `listCalendarSeries` instead.
 */
export const listCalendarEvents = cache(async (): Promise<CalendarEvent[]> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('holidays')
    .select(SELECT)
    .order('start_date')
    .order('name');

  return ((data ?? []) as unknown as JoinedRow[]).map(toEvent);
});

/**
 * The same rows, regrouped into the things a person thinks they created.
 *
 * A weekly assembly is 24 rows and one entry in the list. Grouping here rather
 * than in the client means the count in the tab header, the list, and the
 * delete confirmation all agree without being told to.
 */
export async function listCalendarSeries(): Promise<CalendarSeries[]> {
  return groupIntoSeries(await listCalendarEvents());
}

/**
 * The grouping, as a pure function of the rows.
 *
 * Split out so the cached portal reader (`portal-cache.ts`) can group rows it
 * got from the Data Cache rather than from a query. Same code, one copy: a
 * second implementation of "which row carries the rule" would drift on the
 * first schema change, and this one has an edge case in it worth having once.
 */
export function groupIntoSeries(events: CalendarEvent[]): CalendarSeries[] {
  const byParent = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const key = event.recurrence_parent_id ?? event.id;
    const bucket = byParent.get(key);
    if (bucket) bucket.push(event);
    else byParent.set(key, [event]);
  }

  const series: CalendarSeries[] = [];
  for (const [id, group] of byParent) {
    group.sort((a, b) => a.start_date.localeCompare(b.start_date));

    /*
     * The head is the row carrying the rule and the audience — the parent. It
     * is normally also the earliest date, but not always: a school that deleted
     * a cancelled first assembly leaves the parent row gone and its children
     * behind. Falling back to the earliest remaining row keeps that series
     * visible and editable instead of dropping it off the screen entirely.
     */
    const head = group.find((event) => event.id === id) ?? group[0];

    series.push({
      id: head.id,
      name: head.name,
      holidayType: head.holiday_type,
      color: head.color,
      closesSchool: head.closes_school,
      isSchoolWide: head.is_school_wide,
      recurrence: head.recurrence,
      recurrenceUntil: head.recurrence_until,
      academicSessionId: head.academic_session_id,
      description: head.description,
      classIds: head.classIds,
      departmentIds: head.departmentIds,
      occurrences: group,
      startsOn: group[0].start_date,
      endsOn: group.reduce((latest, event) => (event.end_date > latest ? event.end_date : latest), group[0].end_date),
    });
  }

  return series.sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.name.localeCompare(b.name));
}

/**
 * The audience pickers' options.
 *
 * Classes come from the year the sidebar is on, because a class row IS a year
 * (`classes.academic_session_id`) — offering every year's classes would show
 * "Grade 1" five times with no way to tell them apart.
 */
export const getCalendarLookups = cache(async (): Promise<CalendarLookups> => {
  const supabase = await createClient();
  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const classesQuery = supabase.from('classes').select('id, name').order('sort_order').order('name');
  if (sessionId) classesQuery.eq('academic_session_id', sessionId);

  const [{ data: classes }, { data: departments }] = await Promise.all([
    classesQuery,
    supabase.from('departments').select('id, name').order('name'),
  ]);

  return {
    classes: classes ?? [],
    departments: departments ?? [],
    sessions: year.years.map((option) => ({ id: option.id, name: option.name })),
    currentSessionId: sessionId,
  };
});

/**
 * The calendar as one family or one student sees it.
 *
 * ── The visibility rule, in one place ───────────────────────────────────────
 * A portal reader sees an event when it is for the whole school, or when their
 * own class is named on it. That is the entire rule, and it lives here so the
 * parent portal and the student portal cannot answer it differently.
 *
 * What it deliberately excludes is the department-only event. A staff meeting
 * scoped to Administration is on the calendar and is not the family's business,
 * and before 0322 there was no way to say so — every row in `holidays` reached
 * every portal.
 *
 * RLS is still the real boundary: 0322 gives parents and students read on the
 * scope tables (the same exception 0097 made for `holidays` itself), so a
 * family can see WHICH classes an event names. They can see that for events
 * their own school published, which is what the calendar is for.
 */
export async function listPortalCalendarSeries(classId: string | null): Promise<CalendarSeries[]> {
  const series = await listCalendarSeries();

  return series.filter((row) => {
    if (row.isSchoolWide) return true;
    return classId !== null && row.classIds.includes(classId);
  });
}
