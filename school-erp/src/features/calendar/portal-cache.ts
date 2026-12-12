import 'server-only';

import { unstable_cache } from 'next/cache';

import { createAdminClient } from '@/lib/supabase/server';
import { groupIntoSeries, type CalendarEvent, type CalendarSeries } from '@/features/calendar/queries';
import type { HolidayRow } from '@/types/database';

/**
 * The school calendar, read once for a whole school instead of once per family.
 *
 * ── The problem this is the first answer to ───────────────────────────────
 * SCALE-PLAN SESSION Q: 25 million parents may open the portal inside the same
 * thirty-minute window — results day, a fee deadline — and every page in this
 * product is fully dynamic. Before this file there was no caching in `src/` at
 * all: no `use cache`, no `unstable_cache`, no `revalidate`. Every parent
 * opening the calendar was a round trip to Postgres for rows identical to the
 * ones the parent before them had just been sent.
 *
 * ── Why this page and not a CDN header ────────────────────────────────────
 * The prompt asks for edge caching keyed on the URL. That would be the worst
 * bug in this product: every portal page reads through `createClient()` under
 * the VIEWER's JWT, so the HTML is a function of who asked, and a shared cache
 * keyed on the URL serves one family's fee statement to the next.
 *
 * The calendar is the page where that is escapable, because the personal part
 * is tiny and separable. `holidays` is a per-SCHOOL table; what makes one
 * family's calendar differ from another's is a single filter — is this event
 * school-wide, or is it for my child's class — applied after the read. So the
 * expensive half is shared by every family in the school and the cheap half
 * stays per-request, which is the shape the rest of Session Q has to follow.
 *
 * ── Why `unstable_cache` and not `use cache` ──────────────────────────────
 * `cacheComponents` is not enabled, and Session Q's audit explains why it
 * cannot simply be switched on: the flag turns every route that reads a session
 * into an error, and here that is essentially all 521 pages. Without the flag a
 * `use cache` directive does nothing. `unstable_cache` is what Next's own docs
 * call the previous model, it works today, and on Vercel it is the Data Cache —
 * shared across instances and across deployments, which is the durable sharing
 * the 95%-hit-rate argument actually needs. Plain in-memory caching would not
 * survive a serverless instance.
 *
 * ── How the leak is prevented ─────────────────────────────────────────────
 * Exactly the shape Next documents for authenticated caching: the identity is
 * resolved OUTSIDE the cache, the ids are passed IN as arguments so they become
 * part of the key, and the read uses the ADMIN client scoping explicitly on
 * `school_id` — never the cookie client, whose rows are whatever the first
 * caller's JWT happened to allow. `npm run ci:cachekeys` (G30) refuses all
 * three mistakes, and it understands `unstable_cache` since this session.
 */

/** What a school's whole calendar is tagged with. One school, one tag. */
export function calendarCacheTag(schoolId: string): string {
  return `calendar:${schoolId}`;
}

const SELECT = '*, holiday_classes(class_id), holiday_departments(department_id)';

interface JoinedRow extends HolidayRow {
  holiday_classes: { class_id: string }[] | null;
  holiday_departments: { department_id: string }[] | null;
}

/**
 * How stale a calendar may be.
 *
 * Two minutes. A school publishes a holiday and every family sees it within
 * two, which is faster than the school can tell them by any other means — and
 * a write invalidates the tag anyway, so the window only matters for a change
 * made outside this application. The number is the floor Session Q asks for
 * (30–120s), taken at the top end because this is the least volatile thing in
 * the portal: a calendar changes a few times a term.
 */
const REVALIDATE_SECONDS = 120;

/**
 * Every calendar row this school has for ONE year, cached per school and year.
 *
 * ── The year is in the key AND in the query now ───────────────────────────
 * It used to be in the key only, and the comment here said so: "the rows
 * happen to be the same today — the calendar screens show every year's events
 * and always have". They are not the same, and the screens do not want them to
 * be. `holidays.academic_session_id` is filled on every row in every tenant,
 * and a school that has run two years has two years of rows: DEMOSCH01 has 25
 * under 2025-26 and 25 under 2026-27. Unfiltered, a family reading 2026-27 was
 * handed both — last year's Diwali break drawn on this year's grid, counted in
 * the month tiles, and listed under "All dates" as though it were still to
 * come.
 *
 * The portal screens had already been written as if this filter existed: the
 * grid's empty state says "Everything on THIS YEAR'S calendar has already
 * happened", and `initialMonth` opens on the nearest edge of the series' span
 * precisely so "the year switcher's past years land on a month with something
 * in it". Both sentences are only true of a year-scoped series. The phone's
 * calendar filters on `academic_session_id` too (`Portal.calendar()`), so
 * leaving this unfiltered was also the two surfaces answering "what is on in
 * November" differently.
 *
 * ── Why a NULL year passes as well ────────────────────────────────────────
 * `academic_session_id` is nullable in the table and optional in the form
 * (`calendarEventSchema`), so a school can file Republic Day under no year at
 * all. A strict `eq` would make such a row vanish from every family's calendar
 * in every year, which is a worse answer than showing it in all of them — and
 * it is the same rule the session itself already uses for children, where an
 * enrolment with no session "rides along with whichever year is active"
 * (`lib/auth/parent-session.ts`).
 *
 * With no year at all (a family whose enrolments carry no session) nothing is
 * filtered, which is what the reader saw before this change.
 *
 * Deliberately NOT exported. A caller that could name its own school id could
 * read another school's calendar; the only way in is `portalCalendar` below,
 * which takes its ids from a session it has already verified.
 */
function readSchoolCalendar(schoolId: string, academicYearId: string | null) {
  return unstable_cache(
    async (): Promise<CalendarEvent[]> => {
      // The admin client, scoped by hand. RLS is not doing the scoping here and
      // must not be: a cached RLS read is the leak this whole file avoids.
      const supabase = createAdminClient();

      const query = supabase.from('holidays').select(SELECT).eq('school_id', schoolId);

      // Filters mutate the builder in place and return it, which is how
      // `getCalendarLookups` applies its own optional year filter.
      if (academicYearId) {
        query.or(`academic_session_id.is.null,academic_session_id.eq.${academicYearId}`);
      }

      const { data } = await query.order('start_date').order('name');

      return ((data ?? []) as unknown as JoinedRow[]).map((row) => ({
        ...row,
        classIds: (row.holiday_classes ?? []).map((join) => join.class_id),
        departmentIds: (row.holiday_departments ?? []).map((join) => join.department_id),
      }));
    },
    // The key. Both ids are here rather than only in `tags`, because Next does
    // not use tags to identify an entry — its own reference says so. The
    // year-less reader gets its own entry under a sentinel rather than sharing
    // a key with some year: two different questions, two different answers.
    ['portal-calendar', schoolId, academicYearId ?? 'no-year'],
    {
      tags: [calendarCacheTag(schoolId)],
      revalidate: REVALIDATE_SECONDS,
    },
  )();
}

/**
 * The school's raw calendar rows, for a caller that wants dates rather than
 * series — the portal home screen's "what is coming up" strip, and the next
 * school day it works out from them.
 *
 * Same cached entry as `cachedPortalCalendar`: one read per school per two
 * minutes serves both. That is the point of caching the school's rows rather
 * than each reader's view of them — a second caller costs nothing and needs no
 * second entry.
 *
 * NOT filtered by class. The home screen shows what is coming up for the
 * school, which is what its strip has always shown, and narrowing it here would
 * change that page's meaning rather than its cost. Callers that paint a day for
 * ONE child — `/parent/attendance`'s register grid — must apply the audience
 * test themselves; that page does, and says why.
 *
 * It IS filtered by year now, by the cached read. A register grid for 2026-27
 * must not be greyed out by last year's Diwali.
 */
export async function cachedSchoolHolidays(
  schoolId: string,
  academicYearId: string | null,
): Promise<CalendarEvent[]> {
  return readSchoolCalendar(schoolId, academicYearId);
}

/**
 * The calendar as one family or one student sees it.
 *
 * The school's rows come from the cache; the filter that makes them personal is
 * applied here, per request, on data already in memory. That filter is the
 * whole of the personalisation and it costs nothing.
 *
 * ── The visibility rule, unchanged from `queries.ts` ──────────────────────
 * A portal reader sees an event when it is for the whole school, or when their
 * own class is named on it. Department-scoped events are deliberately excluded:
 * a staff meeting scoped to Administration is on the calendar and is not the
 * family's business.
 *
 * Stated as a contract, because two surfaces answer it: an event reaches a
 * family when it is (a) this school's, (b) this family's YEAR's — or filed
 * under no year — and (c) school-wide, or else NAMES this child's class. A row
 * that fails (c) is not shown and is not described; it is another class's
 * business. `holidays` has no per-family scoping of its own — 00971 grants a
 * parent an unscoped read on the table — so every reader has to apply all
 * three, and anything that does not is showing Grade 10's exam week to a
 * Grade 1 family.
 *
 * RLS is still the real boundary for everything else a portal login can reach.
 * What changed is that this ONE read does its own scoping, in the open, on a
 * table whose rows belong to the school rather than to a family.
 */
export async function cachedPortalCalendar(
  schoolId: string,
  academicYearId: string | null,
  classId: string | null,
): Promise<CalendarSeries[]> {
  const events = await readSchoolCalendar(schoolId, academicYearId);

  const mine = events.filter((event) => {
    if (event.is_school_wide) return true;
    return classId !== null && event.classIds.includes(classId);
  });

  // Grouped AFTER the filter, and grouped here rather than in the cache. The
  // cached value is the school's rows — one entry serving every class — and a
  // series is a view of them that differs per reader.
  return groupIntoSeries(mine);
}
