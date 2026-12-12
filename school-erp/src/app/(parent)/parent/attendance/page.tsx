import type { Metadata } from 'next';
import Link from 'next/link';

import {
  CalendarDays,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  ClipboardCheck,
  Clock,
  TrendingUp,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { PanelEmpty, PanelList, PanelRow, PortalPanel } from '@/features/parents/portal-panel';
import { Meter } from '@/components/shared/board-atoms';
import { columnOf } from '@/components/shared/month-calendar';
import { PageHeader } from '@/components/shared/page-header';
import { requireParentPage, sessionCan } from '@/lib/auth/parent-session';
import { PreviewNotice } from '@/features/parents/portal-states';
import { monthBounds } from '@/features/attendance/reports';
import { formatDays } from '@/features/attendance/status-types';
import { schoolToday } from '@/lib/school-time';
import { cachedWorkingDays } from '@/features/academic-setup/portal-cache';
import { cachedSchoolHolidays } from '@/features/calendar/portal-cache';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AttendanceStatus } from '@/types/database';
import { MonthCalendar, type CalendarDay } from './month-calendar';
import {
  attendanceFigures,
  countsAsPresent,
  countsAsWorkingDay,
  dayAttended,
  HALF_DAY_MEANING,
  isHalfDay,
  STATUS_DOT,
  STATUS_LABEL,
  STATUS_MEANING,
  STATUS_VARIANT,
} from './status';

export const metadata: Metadata = { title: 'Attendance' };

/** The legend, in the order the month is read: the good day first, the one to act on last. */
const LEGEND: { status: AttendanceStatus; label: string }[] = [
  { status: 'present', label: 'Present' },
  { status: 'late', label: 'Late' },
  { status: 'leave', label: 'On leave' },
  { status: 'absent', label: 'Absent' },
  { status: 'holiday', label: 'Holiday / week off' },
];

/** Below this, the page says so in words rather than only colouring a tile. */
const EXPECTED_PERCENT = 75;

function shiftMonth(month: string, by: number): string {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + by, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function addDaysUTC(iso: string, delta: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function weekdayOf(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

/**
 * A punch instant as the school's wall clock — "8:35 am".
 *
 * `first_in` is a `timestamptz`, i.e. an INSTANT, and the server runs on UTC:
 * rendered with the plain formatter an 8:35 arrival prints as "3:05 am", which
 * is not a time anybody was at school. The same 5h30 correction `schoolToday()`
 * exists for, one unit down — and done with `timeZone`, not by adding
 * `SCHOOL_OFFSET_MS` to the epoch and reading it back as UTC, because that
 * trick produces a Date that lies about its own timezone and only works if
 * every later reader remembers to keep lying.
 *
 * Formatted HERE, on the server, rather than passed as an ISO string for the
 * calendar to format: `MonthCalendar` is a client component, and shipping a
 * timezone rule to the browser means the arrival time is whatever the phone's
 * clock is set to — a family travelling, or a phone left on the wrong zone,
 * would be shown a time the school never recorded.
 */
function clockTime(instant: string | null): string | null {
  if (!instant) return null;
  const at = Date.parse(instant);
  if (Number.isNaN(at)) return null;
  return new Date(at)
    .toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    })
    /* en-IN gives "8:35 am" on Node and "8:35 AM" in some ICU builds; the
       portal writes times in lower case everywhere else. */
    .toLowerCase();
}

/** One step of the month stepper — a link, or a dead arrow when there is nowhere to go. */
function StepLink({
  href,
  label,
  icon: Icon,
  disabled,
}: {
  href: string;
  label: string;
  icon: typeof ChevronLeft;
  disabled?: boolean;
}) {
  const face = 'flex size-11 shrink-0 items-center justify-center rounded-md';

  /* Rendered rather than hidden. The next arrow used to vanish on the current
     month, which moved the month name sideways under the thumb that had just
     tapped it. */
  if (disabled) {
    return (
      <span className={cn(face, 'text-muted-foreground/30')} aria-hidden>
        <Icon className="size-4" />
      </span>
    );
  }

  return (
    <Link href={href} aria-label={label} className={cn(face, 'hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring')}>
      <Icon className="size-4" />
    </Link>
  );
}

/**
 * One row per month of the year, newest first.
 *
 * A single month's percentage has no scale a family can hold it against: 88% is
 * either unremarkable or the worst month she has had, and the page could not say
 * which. Each row opens that month in the grid, which is also what makes the
 * stepper at the top of the page discoverable.
 *
 * The bar is `primary`, not `auto`: `auto` paints anything short of a perfect
 * month amber, which would light four rows of a perfectly ordinary year. The
 * percentage carries the verdict, and only below the expected figure.
 */
function MonthTrail({
  trail,
  month,
}: {
  trail: [string, { attended: number; working: number }][];
  /** The month the grid is showing, marked "showing" in the list. */
  month: string;
}) {
  return (
    <PortalPanel
      tone="sky"
      icon={TrendingUp}
      title="Month by month"
      hint="Every month the register has been marked. Tap one to open it."

    >
      <ul className="divide-y rounded-lg border">
        {trail.map(([key, bucket]) => {
          const pct = Math.round((bucket.attended / bucket.working) * 100);
          const showing = key === month;
          return (
            <li key={key}>
              <Link
                href={`/parent/attendance?month=${key}`}
                aria-current={showing ? 'true' : undefined}
                className={cn(
                  'block px-4 py-2.5 transition-colors hover:bg-accent',
                  showing && 'bg-accent/50',
                )}
              >
                <div className="flex items-center justify-between gap-3">
                  <p className="truncate text-sm font-medium">
                    {monthBounds(key).label}
                    {showing && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        showing
                      </span>
                    )}
                  </p>
                  <p
                    className={cn(
                      'shrink-0 text-sm font-semibold tabular-nums',
                      pct < EXPECTED_PERCENT && 'text-destructive',
                    )}
                  >
                    {pct}%
                  </p>
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <Meter done={bucket.attended} total={bucket.working} tone="primary" />
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {formatDays(bucket.attended)}/{bucket.working}
                  </span>
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </PortalPanel>
  );
}

/**
 * The register for one child, one month at a time — a calendar grid rather
 * than a date list, because "was she marked absent" is a shape a parent
 * already reads at a glance from every other calendar on their phone.
 *
 * The summary figures above the grid are scoped to the same month the grid
 * shows, using the same arithmetic as the school-side reports: attended is
 * present plus late, over present plus late plus absent plus leave. Holidays
 * and days nobody marked are excluded from both, so a half-marked month
 * doesn't read as a bad one.
 *
 * That rule is not written out here any more: `countsAsPresent`,
 * `countsAsWorkingDay` and `attendanceFigures` in `./status` are where it
 * lives, beside the vocabulary (`ATTENDANCE_STATUSES`) they classify. It was
 * spelled out in three places in this file, and every other reader of the
 * register — the home card, the phone app — spelled out its own, which is how
 * two surfaces came to quote different attendance for the same child.
 *
 * Everything a day means is reachable by TAP — see `MonthCalendar`. What the
 * grid cannot say, the two panels beside it say in sentences: how the month
 * adds up, and which days are worth a word with the teacher. A family should
 * never have to decode a colour to find out their child was marked absent.
 *
 * There is no `.eq('school_id')` and no permission check in the query. 0133 put
 * both in the SELECT policy — this returns this child's register or nothing.
 */
export default async function ParentAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const session = await requireParentPage('parent_attendance');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Attendance" description="See which days your child came to school." />
        <PreviewNotice what="the attendance register" />
      </>
    );
  }

  const params = await searchParams;
  const thisMonth = schoolToday().slice(0, 7);
  const month = /^\d{4}-\d{2}$/.test(params.month ?? '') ? params.month! : thisMonth;
  const { from, to, label } = monthBounds(month);

  // Whole weeks, Monday first, like every month grid in the app.
  const gridStart = addDaysUTC(from, -columnOf(weekdayOf(from)));
  const gridEnd = addDaysUTC(to, 6 - columnOf(weekdayOf(to)));

  /* One query, a year wide — the month on screen AND the trail beside it come
     out of the same rows. Asked as a second round trip it would have been a
     second wave on a page that already waits for three (0376); a year of one
     child's register is ~250 rows.

     The window is anchored to BOTH ends: twelve months back from whichever of
     today and the month being read is earlier, forward to whichever is later.
     Ending it at the month on screen looked right and wasn't — opening an
     unmarked May fetched nothing after May, so the trail that exists to say
     "try one of these months instead" was empty on the one screen that needed
     it. */
  const trailFrom = [`${shiftMonth(month, -11)}-01`, `${shiftMonth(thisMonth, -11)}-01`].sort()[0];
  const thisMonthEnd = monthBounds(thisMonth).to;
  const trailTo = to > thisMonthEnd ? to : thisMonthEnd;

  const supabase = await createClient();

  /*
   * One read about the child; two about the school, from the cache the home
   * screen already fills.
   *
   * The register is this child's and is read per request. The shape of the
   * week and the school's calendar are the same rows for every family in the
   * school, and `cachedWorkingDays` / `cachedSchoolHolidays` were built for
   * exactly that — this page simply was not using them, so every parent opening
   * their child's attendance re-read both (SCALE-PLAN SESSION M).
   *
   * The holidays come back unfiltered by date because the cache holds the
   * school's whole calendar under one key; the window this page draws is
   * applied below, where it always was.
   */
  const [{ data: rows }, workingDayRows, holidayEvents] = await Promise.all([
    supabase
      .from('attendance')
      /* `first_in`/`last_out` are the punch pair the attendance module already
         records (0264); nothing in the portal showed them, so a family could
         see THAT the day was marked present but never what time their child
         reached school or left it — the two facts a parent asks about most
         after the mark itself. Row-level, not column-level, security: these
         ride the same policy the rest of the row already passes. */
      // `day_value`: a half-day status is half a day attended (0630).
      .select('id, date, status, day_value, remark, first_in, last_out')
      .eq('student_id', child.id)
      .gte('date', trailFrom)
      .lte('date', trailTo)
      .order('date', { ascending: true }),
    cachedWorkingDays(session.schoolId, session.activeYear?.id ?? null),
    cachedSchoolHolidays(session.schoolId, session.activeYear?.id ?? null),
  ]);

  /**
   * The calendar entries that are this child's business, in this grid's window.
   *
   * ── Two filters, both of which were missing ───────────────────────────────
   * The window test was here already. The AUDIENCE test was not: the cache
   * hands back the school's whole calendar, so an entry naming one class was
   * being painted onto every child's register — a UKG field trip greyed out a
   * LKG child's Thursday. `is_school_wide` is maintained by trigger, so asking
   * it costs no join; a scoped entry has to name this child's own class.
   */
  const relevantEvents = holidayEvents.filter(
    (event) =>
      event.start_date <= gridEnd &&
      event.end_date >= gridStart &&
      (event.is_school_wide ||
        (child.class_id !== null && event.classIds.includes(child.class_id))),
  );

  const history = rows ?? [];
  const marked = history.filter((row) => row.date >= from && row.date <= to);
  const byDate = new Map(marked.map((row) => [row.date, row]));

  // Sunday off, everything else on, unless the school has configured this weekday otherwise.
  const workingByWeekday = new Map<number, boolean>(
    (workingDayRows ?? []).map((row) => [row.weekday, row.is_working]),
  );
  const isWeekOff = (weekday: number) => !(workingByWeekday.get(weekday) ?? weekday !== 0);

  /**
   * A closure and an event are not the same thing, and this grid was treating
   * them as one.
   *
   * ── The bug this splits ──────────────────────────────────────────────────
   * Every calendar entry went into one map and every date in that map was
   * drawn as a holiday and described as "the school was closed". But since
   * 0322 `holiday_type` is only a label and a colour — what actually shuts a
   * school is `closes_school` — so a sports day, a parent-teacher meeting or a
   * morning assembly was greying out a school day and telling the family the
   * building had been shut. On the demo tenant that is four Mondays in October,
   * each carrying a "Morning Assembly" with `closes_school: false`, every one
   * of them reported to parents as a closure.
   *
   * `is_working_day()`, `leave_day_class()` and `nextSchoolDay()` all read the
   * flag rather than the type for exactly this reason; this grid was the one
   * reader that did not.
   *
   * A non-closing entry is not discarded, though — "there is a morning assembly
   * on Monday" is a thing a parent wants on the day. It stays as an EVENT: the
   * day keeps its normal face and the entry is named in the detail panel.
   *
   * Scoped closures count. `nextSchoolDay` requires `is_school_wide` because it
   * answers "when does the building next open"; this answers "was MY child
   * expected", and an entry that names her class and closes it closed her
   * school day. `relevantEvents` has already discarded anything aimed at
   * somebody else's class.
   */
  const closureByDate = new Map<string, string>();
  const eventByDate = new Map<string, string>();
  for (const entry of relevantEvents) {
    const target = entry.closes_school ? closureByDate : eventByDate;
    const start = entry.start_date < gridStart ? gridStart : entry.start_date;
    const end = entry.end_date > gridEnd ? gridEnd : entry.end_date;
    for (let date = start; date <= end; date = addDaysUTC(date, 1)) {
      target.set(date, entry.name);
    }
  }

  const counts = marked.reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    return acc;
  }, {});
  /* The month's figure, through the shared rule rather than re-summed here.
     `counts` stays for the tiles and the legend, which report one status each;
     the FRACTION is `status.ts`'s business, because a late day counting as
     present and a holiday counting as neither are decisions that have to come
     out the same on this page, on the home card and on the phone. They were
     spelled out inline here, which is how the app's own register came to read
     a late day as leave and quote a lower percentage than this page for the
     same child. */
  const { attended, working, percent } = attendanceFigures(marked);

  const todayIso = schoolToday();

  const cells: CalendarDay[] = [];
  for (let date = gridStart; date <= gridEnd; date = addDaysUTC(date, 1)) {
    const inMonth = date >= from && date <= to;
    const row = inMonth ? byDate.get(date) : undefined;
    cells.push({
      date,
      day: Number(date.slice(8, 10)),
      inMonth,
      status: row?.status ?? null,
      halfDay: row ? isHalfDay(row) : false,
      remark: row?.remark ?? null,
      inAt: clockTime(row?.first_in ?? null),
      outAt: clockTime(row?.last_out ?? null),
      holiday: inMonth ? (closureByDate.get(date) ?? null) : null,
      event: inMonth ? (eventByDate.get(date) ?? null) : null,
      weekOff: inMonth && isWeekOff(weekdayOf(date)),
    });
  }

  /* The days a family opened this page for: anything that is not a plain
     present, plus any day the teacher wrote against. The old panel listed only
     the noted days, so a silent absence — the commonest kind — appeared
     nowhere on the page except as a red square. */
  const toLookAt = marked.filter(
    (row) => row.status !== 'present' || row.remark || isHalfDay(row),
  );
  const absences = counts.absent ?? 0;

  /* Whether this login may actually file one, asked the way /parent/leave asks
     it: the page key with `edit`, and not in a year that is records only. */
  const canApplyForLeave =
    sessionCan(session, 'parent_leave', 'edit') && !session.isReadOnlyYear;

  /* The same arithmetic as the tiles, one bucket per month, so a family can see
     whether this month is the usual shape or a change. Months nobody marked are
     dropped rather than drawn at 0% — an unfilled register is not a bad month. */
  const trail = [
    ...history
      .reduce((acc, row) => {
        const key = row.date.slice(0, 7);
        const bucket = acc.get(key) ?? { attended: 0, working: 0 };
        /* The same two tests the tiles above are drawn from — named, not
           repeated. A second copy of this arithmetic is a second chance for
           the trail to disagree with the month it is a trail of. */
        if (countsAsWorkingDay(row.status)) {
          bucket.working += 1;
          // How much of the day, not just whether: a half day is half (0630).
          if (countsAsPresent(row.status)) bucket.attended += dayAttended(row);
        }
        acc.set(key, bucket);
        return acc;
      }, new Map<string, { attended: number; working: number }>())
      .entries(),
  ]
    .filter(([, bucket]) => bucket.working > 0)
    .sort((a, b) => b[0].localeCompare(a[0]));

  const summary =
    percent === null
      ? `No school days have been marked for ${child.first_name} in ${label} yet.`
      : `${child.first_name} was in class on ${formatDays(attended)} of the ${working} school day${
          working === 1 ? '' : 's'
        } marked in ${label} — ${percent}%.`;

  return (
    <>
      <PageHeader
        title="Attendance"
        description={`Every school day of ${label}, exactly as the class teacher marked it.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {/* The month stepper, as one control rather than three loose links:
                a back arrow, the month it is showing, a forward arrow. */}
            <div className="flex items-center gap-0.5 rounded-none border border-border bg-card p-0.5">
              <StepLink
                href={`/parent/attendance?month=${shiftMonth(month, -1)}`}
                label={`Show ${monthBounds(shiftMonth(month, -1)).label}`}
                icon={ChevronLeft}
              />
              <span className="min-w-32 text-center text-sm font-semibold">{label}</span>
              <StepLink
                href={`/parent/attendance?month=${shiftMonth(month, 1)}`}
                label={`Show ${monthBounds(shiftMonth(month, 1)).label}`}
                icon={ChevronRight}
                disabled={month >= thisMonth}
              />
            </div>
            {month !== thisMonth && (
              <Link
                href={`/parent/attendance?month=${thisMonth}`}
                className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                This month
              </Link>
            )}
          </div>
        }
      />

      {/*
        The calendar is drawn for EVERY month, marked or not.

        It used to be a fork: no marks in this month and the whole grid was
        replaced by an `EmptyState` reading "Nothing marked yet". That is how a
        family arriving on the 1st — or any day before the teacher opens the
        register, or at any point in a month the school has not reached — met a
        page with no calendar on it at all, and therefore no date to tap and no
        way to discover that tapping a date is what this page does. On the demo
        tenant today it is the DEFAULT view: the register runs to 22 September
        and the page opens on October, so the screen a parent actually gets is
        an apology where the month should be.

        An unmarked month is not an empty month. It still knows which days are
        weekends, which are declared holidays, which have not happened yet, and
        which the teacher simply has not filled — and `describe()` in
        `MonthCalendar` already has a sentence for each of those four. Drawing
        the grid costs nothing extra (the cells are built above either way) and
        turns "nothing here" into a month a family can read.

        What the fork was RIGHT about is that a blank page needs a door out, so
        `MonthTrail` — the list of months that do have a register — is no longer
        conditional on there being marks. It is the one thing a parent in this
        state actually wants.
      */}
      <div className="space-y-4">
          {/* The month's figures, at the size and in the row the staff registers
              give theirs. They led as four small captions in a card BESIDE the
              grid, which put the one number a parent came for — the percentage —
              level with the third week of the month and a third of the way
              across the page. */}
          {/* Two up from the narrowest width, not from `sm`. Four tiles stacked
              one per row on a 390px phone is ~540px of figures before the
              calendar starts — the grid, which is what a family opened the page
              for, began below the fold. The hints are written short enough to
              survive the 180px column; the month and the arithmetic are said in
              full in the panel footer below.

              Only when something IS marked. Four tiles reading "—", 0, 0, 0 is
              a row of noughts dressed as a result, and it would push the one
              thing an unmarked month has to show — the calendar — down behind
              260px of nothing. */}
          {marked.length > 0 && (
          <div className="grid gap-3 grid-cols-2 sm:gap-4 xl:grid-cols-4 2xl:grid-fill-4">
            <MetricTile
              label="Attendance"
              value={percent === null ? '—' : `${percent}%`}
              hint={`${formatDays(attended)} of ${working} school day${working === 1 ? '' : 's'}`}
              icon={ClipboardCheck}
              tone={percent !== null && percent < EXPECTED_PERCENT ? 'destructive' : 'success'}
              index={0}
            />
            <MetricTile
              label="Present"
              value={counts.present ?? 0}
              hint="In class, on time"
              icon={CircleCheck}
              tone="success"
              index={1}
            />
            <MetricTile
              label="Absent"
              value={absences}
              hint={
                (counts.leave ?? 0) > 0
                  ? `${counts.leave} more on approved leave`
                  : 'None this month'
              }
              icon={CircleX}
              tone={absences > 0 ? 'warning' : 'neutral'}
              index={2}
            />
            <MetricTile
              label="Late"
              value={counts.late ?? 0}
              hint="Arrived after roll call"
              icon={Clock}
              tone={(counts.late ?? 0) > 0 ? 'warning' : 'neutral'}
              index={3}
            />
          </div>
          )}

          {/* A month grid has a natural size, and stretching it across the
              shell's full 100rem turns every day into a 150x44 rectangle — a
              table with numbers in it, not a calendar. So the grid keeps a
              column of its own and the notes take the space beside it. */}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,27rem)_minmax(0,1fr)] lg:items-start [&>*]:min-w-0">
            <PortalPanel
              tone="emerald"
              icon={CalendarDays}
              title={label}
              hint="Tap a date to see how the day was marked."
              footer={
                percent !== null && percent < EXPECTED_PERCENT
                  ? `${summary} That is under the ${EXPECTED_PERCENT}% the school looks for — the class teacher can tell you more.`
                  : summary
              }
            >
              <MonthCalendar days={cells} today={todayIso} childName={child.first_name} />

              {/* The legend carries this month's counts, so it doubles as the
                  breakdown — a key that only names colours makes the reader
                  count squares to find out how many absences there were.

                  In an unmarked month it reverts to being a plain key: every
                  count would be nought, and four noughts beside four colours
                  reads as "your child missed everything" rather than as "the
                  register is empty". */}
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1.5 border-t border-border pt-3 text-xs text-muted-foreground">
                {LEGEND.map(({ status, label: name }) => (
                  <span key={status} className="flex items-center gap-1.5">
                    <span className={cn('size-2 rounded-full', STATUS_DOT[status])} aria-hidden />
                    {name}
                    {marked.length > 0 && status !== 'holiday' && (
                      <span className="font-medium text-foreground tabular-nums">
                        {counts[status] ?? 0}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            </PortalPanel>

            <div className="flex min-w-0 flex-col gap-4">
            <PortalPanel
              tone={absences > 0 ? 'rose' : toLookAt.length > 0 ? 'amber' : 'slate'}
              icon={toLookAt.length > 0 ? CalendarOff : CircleCheck}
              title="Days to look at"
              hint="Every day that was not a plain present, and everything the teacher wrote."
              footer={
                toLookAt.length === 0 ? undefined : (
                  <>
                    Ring the office if any of these is not how you remember the day.
                    {/*
                      The door to leave, from the one screen that makes a family
                      want it.

                      The natural moment to regularise an absence is the moment
                      you see it, and this page had no route to the leave form at
                      all — the family had to find Leave in the launcher and
                      start again. The phone's register has offered exactly this
                      since it was built, which made the browser the poorer of
                      the two surfaces at the point of the question.

                      Only where the absence is this child's to explain and the
                      year can still be acted on: a read-only year refuses an
                      application (`canApply` on /parent/leave), and offering a
                      link into a form that will not accept anything is worse
                      than offering nothing. No date is passed — there is no
                      pre-filled form to carry it into, so this is a shortcut
                      rather than a half-built feature pretending otherwise.
                    */}
                    {canApplyForLeave && absences > 0 && (
                      <>
                        {' '}
                        <Link
                          href="/parent/leave"
                          className="font-medium text-foreground underline underline-offset-2"
                        >
                          Apply for leave
                        </Link>{' '}
                        if a day off was expected.
                      </>
                    )}
                  </>
                )
              }
            >
              {toLookAt.length === 0 ? (
                <PanelEmpty>
                  {/* Two different nothings. "In class every day" is a good
                      report; said about a month nobody has marked it is a
                      claim the register does not support. */}
                  {marked.length === 0
                    ? `Nothing has been marked for ${label} yet, so there is nothing to look at.`
                    : `${child.first_name} was in class every day the register was marked this month.`}
                </PanelEmpty>
              ) : (
                <PanelList>
                  {toLookAt.map((row) => (
                    <PanelRow
                      key={row.id}
                      label={formatDate(row.date, 'EEEE, d MMMM')}
                      hint={
                        row.remark ??
                        (isHalfDay(row) ? HALF_DAY_MEANING : STATUS_MEANING[row.status])
                      }
                      badge={
                        <Badge variant={STATUS_VARIANT[row.status]}>
                          {STATUS_LABEL[row.status]}
                          {isHalfDay(row) ? ' · half day' : ''}
                        </Badge>
                      }
                    />
                  ))}
                </PanelList>
              )}
            </PortalPanel>

            {/* `> 0`, not `> 1`. The second test was written for a page that
                always had a marked month on screen, where a trail of one was
                the month you were already reading. Now that an unmarked month
                draws too, the single marked month a school has is exactly the
                row a parent stranded in October needs to see. */}
            {trail.length > 0 && (
              <MonthTrail trail={trail} month={month} />
            )}
            </div>
          </div>
      </div>
    </>
  );
}
