import type { Metadata } from 'next';
import Link from 'next/link';

import {
  CalendarDays,
  ClipboardCheck,
  Clock,
  CreditCard,
  GraduationCap,
  Megaphone,
  MessageCircle,
  Sparkles,
  TriangleAlert,
  Wallet,
  type LucideIcon,
} from '@/components/icons';
import { GlassPanel } from '@/components/dashboard/glass';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cachedWorkingDays } from '@/features/academic-setup/portal-cache';
import { cachedSchoolHolidays } from '@/features/calendar/portal-cache';
import { cachedNoticeBoard } from '@/features/communication/portal-notices-cache';
import { PARENT_PAGE_LABELS, type ParentPageKey } from '@/lib/auth/parent-permissions';
import { requireParentPortal, sessionCan } from '@/lib/auth/parent-session';
import { PreviewNotice } from '@/features/parents/portal-states';
import { createClient } from '@/lib/supabase/server';
import { schoolToday } from '@/lib/school-time';
import { formatCurrency, formatDate, fullName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ParentLauncher } from '@/app/(parent)/parent-apps';
import { PARENT_NAV } from '@/app/(parent)/parent-nav';
import { AttendanceRing } from '@/app/(parent)/parent/attendance-ring';
import { attendanceFigures } from '@/app/(parent)/parent/attendance/status';
import { noticeBoardScopeForChild } from '@/app/(parent)/parent/notices/notice-scope';
import { PortalGreeting } from '@/app/(parent)/parent/portal-greeting';
import { nextSchoolDay } from '@/app/(parent)/parent/next-school-day';

export const metadata: Metadata = { title: 'Parent portal' };

/**
 * The family's home screen.
 *
 * ── What this screen is for ────────────────────────────────────────────────
 * It is not a console. A head opening `/dashboard` is starting a shift and wants
 * the figures they will act on; a parent opening this is checking in, on a
 * phone, and wants four answers — is my child attending, do I owe anything, what
 * has the school said, and what is coming up. Everything below is those four in
 * that order, and nothing else earns a place.
 *
 * So the page reads top to bottom as a phone app does:
 *
 *  1. **Who** — the greeting band, with the child's face and the next school day.
 *  2. **Where you can go** — the launcher, twelve app cards (see `ParentLauncher`).
 *  3. **What you came for** — the four answers, as cards.
 *  4. **Where it is going** — the growth banner onto results.
 *
 * ── Every panel is gated ───────────────────────────────────────────────────
 * On the family's OWN grants, exactly as the staff dashboard gates on the
 * caller's. A school that does not show fees to parents gets a page with no
 * money on it — the card is ABSENT, which is a different and better thing than a
 * card reading zero or a locked door. The queries are gated too, so a hidden
 * panel costs no round trip.
 */

/** The small tinted square beside a card's title. */
function Head({ icon: Icon, tone, children }: { icon: LucideIcon; tone: string; children: string }) {
  return (
    <span className="flex items-center gap-2">
      <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', tone)}>
        <Icon className="size-4" aria-hidden />
      </span>
      {children}
    </span>
  );
}

const TONE = {
  success: 'bg-success/15 text-success-strong',
  warning: 'bg-warning/20 text-warning-strong',
  info: 'bg-info/15 text-info-strong',
  primary: 'bg-primary/12 text-primary',
  neutral: 'bg-muted text-muted-foreground',
} as const;

export default async function ParentPortalHome({
  searchParams,
}: {
  searchParams: Promise<{ denied?: string }>;
}) {
  const session = await requireParentPortal();
  const { denied } = await searchParams;

  const child = session.activeChild;
  if (!child) {
    return (
      <>
        <PageHeader title="Overview" description="See your child’s fees, marks and school updates." />
        <PreviewNotice what="the overview" />
      </>
    );
  }

  const can = (page: ParentPageKey) => sessionCan(session, page);

  /*
   * Derived from `PARENT_NAV`, not written out here.
   *
   * It WAS written out — thirteen keys in an array — and it went stale the first
   * time the portal gained a page: Help Desk was added to `PARENT_NAV`, to the
   * permission vocabulary, to the roles editor and to the database, the page
   * worked when typed into the address bar, and the tile simply never appeared on
   * the family's home screen. Nothing failed; the launcher was handed a list that
   * did not mention it.
   *
   * The layout next door has always derived its strip this way, which is why the
   * inner pages' menu was right while the home screen's was not — the two lists
   * disagreed and only one of them was maintained.
   *
   * `SERIES_CATALOGUE` learned the same lesson with `GROUP_ORDER`, and its
   * comment is worth repeating: a hand-maintained copy of "which things exist"
   * is a copy that goes stale silently, and this one did.
   */
  const allowed = PARENT_NAV.map((item) => item.key).filter(can);

  const supabase = await createClient();

  /* `schoolToday()`, not `new Date().toISOString()`: IST is 5h30 ahead of UTC,
     so between midnight and half past five in the morning the plain form names
     YESTERDAY — and a parent opening this before school would be shown last
     month's attendance on the 1st, and challans that fell due today counted as
     not yet overdue. */
  const today = schoolToday();
  const monthStart = `${today.slice(0, 7)}-01`;

  /* The ACTIVE child's classroom, through the one function that decides which.
     `/parent/notices` draws the same board from the same scope, and a strip on
     this page that quietly widened to the guardian's other children would
     contradict the page it links to. See `notices/notice-scope.ts`. */
  const noticeScope = noticeBoardScopeForChild(child);

  const [
    attendance,
    challans,
    receipts,
    leave,
    documents,
    holidays,
    workingDays,
    notices,
    reads,
    results,
  ] = await Promise.all([
    can('parent_attendance')
      ? supabase
          .from('attendance')
          // `day_value`: a half-day status is half a day attended (0630).
          .select('status, day_value')
          .eq('student_id', child.id)
          .gte('date', monthStart)
          .lte('date', today)
      : Promise.resolve({ data: null }),
    can('parent_fees')
      ? supabase
          .from('fee_challans')
          .select('amount, status, valid_till')
          .eq('student_id', child.id)
          .eq('status', 'issued')
      : Promise.resolve({ data: null }),
    can('parent_fees')
      ? supabase
          .from('fee_receipts')
          .select('id, receipt_no, amount, paid_on')
          .eq('student_id', child.id)
          .is('deleted_at', null)
          .order('paid_on', { ascending: false })
      : Promise.resolve({ data: null }),
    can('parent_leave')
      ? supabase
          .from('student_leave_requests')
          .select('id, status, leave_type, start_date, end_date, updated_at')
          .eq('student_id', child.id)
          .order('start_date', { ascending: false })
          .limit(4)
      : Promise.resolve({ data: null }),
    can('parent_documents')
      ? supabase
          .from('student_documents')
          .select('id', { count: 'exact', head: true })
          .eq('student_id', child.id)
          .eq('status', 'pending')
      : Promise.resolve({ count: 0 }),
    /* ── The three reads on this page that belong to the SCHOOL ──────────
       The calendar, the shape of the week and the notice board are identical
       for every family in the school — and this is the most-visited page in the
       portal, so before caching they were three round trips per family per
       visit for answers nobody's child could change. All three now come from
       the Data Cache, keyed on the school and the year taken from a session
       this request has already verified.

       Everything else in this Promise.all is about THIS child and stays
       exactly as it was. See `features/calendar/portal-cache.ts` for the shape
       and for why an RLS read may never be cached. */
    can('parent_calendar')
      ? cachedSchoolHolidays(session.schoolId, session.activeYear?.id ?? null)
      : Promise.resolve([]),
    /* Allowed to come back empty: `working_days` is a staff table in some
       tenants, so a school may simply have no rows. That is not an error —
       `nextSchoolDay` falls back to the same Sunday-off default the database's
       own `is_working_day()` uses. */
    cachedWorkingDays(session.schoolId, session.activeYear?.id ?? null),
    can('parent_notices')
      ? cachedNoticeBoard(
          session.schoolId,
          session.activeYear?.id ?? null,
          noticeScope.classId,
          noticeScope.sectionId,
        )
      : Promise.resolve([]),
    can('parent_notices')
      ? supabase.from('communication_reads').select('communication_id')
      : Promise.resolve({ data: null }),
    can('parent_results')
      ? supabase.rpc('my_child_results', { p_student_id: child.id })
      : Promise.resolve({ data: null }),
  ]);

  const marked = attendance.data ?? [];
  const absent = marked.filter((row) => row.status === 'absent').length;
  const onLeave = marked.filter((row) => row.status === 'leave').length;
  /*
    The FRACTION comes from the shared rule, not from a sum of its own.

    It used to be `present / marked.length` right here — and `marked` is every
    row the register holds for the month, `holiday` included. So a month with a
    week of Diwali in it divided the days she attended by the days she attended
    PLUS the days the school was shut, and this card quoted a lower percentage
    than `/parent/attendance` for the same child in the same month. The ring and
    the detail page were two answers to one question, and the only one a parent
    could check against the calendar was the detail page's.

    `attendanceFigures` is where that arithmetic lives now: a late day counts as
    present, a holiday counts in neither half, and an empty register is null
    rather than 0%. `attended` is reused as the Present tally rather than summed
    again beside it — "which days count as present" was spelled out twice in
    this block, and a card whose ring and whose tally could disagree about a
    late morning is exactly the fault being fixed.

    Unchanged on purpose: Absent and Leave stay their own one-status counts.
    Neither is a fraction, and `attendanceFigures` has nothing to say about them.
  */
  const { attended: present, working: schoolDays, percent: attendancePercent } =
    attendanceFigures(marked);

  const openChallans = challans.data ?? [];
  const outstanding = openChallans.reduce((sum, row) => sum + Number(row.amount), 0);
  const overdue = openChallans.filter((row) => row.valid_till && row.valid_till < today).length;
  const paidRows = receipts.data ?? [];
  const paid = paidRows.reduce((sum, row) => sum + Number(row.amount), 0);

  const requests = leave.data ?? [];
  const pendingLeave = requests.filter((row) => row.status === 'pending').length;
  const pendingDocuments = documents.count ?? 0;

  /*
    Everything still to come, soonest first — an entry that STARTED last week
    and runs through next is still "upcoming" to a family living inside it,
    which is why the test is on `end_date`.

    ── And only what is this child's business ─────────────────────────────────
    `cachedSchoolHolidays` returns the SCHOOL's rows: that is its contract, it
    says so, and it is what makes one cached entry serve every classroom. The
    audience test is the caller's, and this caller had never applied it — so
    the strip on a family's home screen listed Grade 10's exam week and the
    Administration department's staff meeting. `/parent/attendance`'s register
    grid applies exactly this one-line test, for exactly this reason, and the
    two surfaces reading the same cache differently is the defect, not the
    narrowing.

    This strip is about ONE child — the active one, whose class the rest of the
    page is built from — so "the whole school, plus this child's class" is what
    "coming up" means here. A row that fails the test is not another thing to
    mention more quietly; it is another class's business.

    `nextSchoolDay` deliberately keeps the UNFILTERED list: its own rule is
    `closes_school && is_school_wide`, so no class-scoped row can reach it and
    narrowing first would change nothing while implying it had.
  */
  const upcoming = holidays
    .filter(
      (row) =>
        row.end_date >= today &&
        (row.is_school_wide ||
          (child?.class_id != null && row.classIds.includes(child.class_id))),
    )
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
    .slice(0, 4);

  const nextDay = nextSchoolDay(today, holidays, workingDays);

  const readIds = new Set((reads.data ?? []).map((row) => row.communication_id));
  /* The board is cached whole and sliced here — four is what this strip shows,
     and asking the cache for four would have been a second entry holding a
     prefix of the one the notices page already has. */
  const noticeRows = notices.slice(0, 4);

  /* The newest exam the school has released. The RPC hands its lines back
     newest-first and `/parent/results` renders them in that order, so taking
     the first group here and there cannot disagree. */
  const resultLines = results.data ?? [];
  const latestExamId = resultLines[0]?.exam_id ?? null;
  const latestExam = latestExamId
    ? {
        name: resultLines[0].exam_name as string,
        lines: resultLines.filter((line) => line.exam_id === latestExamId).slice(0, 4),
      }
    : null;

  /**
   * The feed — one list from three tables, newest first.
   *
   * Built here rather than queried because there is no activity TABLE and there
   * should not be: a receipt, a leave decision and a notice are already recorded
   * where they belong, and a fourth copy of them would be a thing to keep in
   * step. Three small arrays already in memory sort faster than the round trip
   * that would avoid the sort.
   */
  const activity = [
    ...paidRows.slice(0, 3).map((row) => ({
      at: row.paid_on,
      icon: CreditCard,
      tone: TONE.success,
      title: `Fee payment of ${formatCurrency(Number(row.amount))}`,
      hint: `${formatDate(row.paid_on)} · Receipt ${row.receipt_no}`,
      href: '/parent/fees',
    })),
    ...requests
      .filter((row) => row.status !== 'pending')
      .slice(0, 3)
      .map((row) => ({
        at: row.start_date,
        icon: CalendarDays,
        tone: row.status === 'approved' ? TONE.success : TONE.warning,
        /* The type is already a whole phrase — `STUDENT_LEAVE_TYPES` are "Sick
           Leave", "Personal Leave", "Vacation" — so appending the word made
           "Sick Leave leave rejected". And the decision is said in the words
           `/parent/leave` uses on its own badge and tile: a family is told a
           request was "not approved", not that it was "rejected". */
        title: `${row.leave_type} ${row.status === 'approved' ? 'approved' : 'not approved'}`,
        hint: formatDate(row.start_date),
        href: '/parent/leave',
      })),
    ...noticeRows.slice(0, 3).map((row) => ({
      at: row.sent_at?.slice(0, 10) ?? today,
      icon: Megaphone,
      tone: TONE.primary,
      title: 'New notice published',
      hint: `${row.sent_at ? formatDate(row.sent_at) : 'Recently'} · ${row.title}`,
      href: '/parent/notices',
    })),
  ]
    .filter((row) => row.at)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 4);

  const classLabel = [child.class_name, child.section].filter(Boolean).join(' · ') || 'Student';

  return (
    <>
      {denied && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2.5 text-sm"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            Your school does not show{' '}
            <strong>{PARENT_PAGE_LABELS[denied as ParentPageKey] ?? 'that page'}</strong> in the
            parent portal. Please contact the office if you need it.
          </span>
        </div>
      )}

      <PortalGreeting
        parentName={session.guardian?.full_name ?? session.fullName ?? null}
        child={{
          name: fullName(child.first_name, child.last_name),
          classLabel,
          admissionNo: child.admission_no ?? null,
          rollNo: child.roll_no ?? null,
          photoUrl: child.photo_url ?? null,
        }}
        aside={
          nextDay && can('parent_calendar')
            ? {
                label: 'Next school day',
                value: nextDay.label,
                hint: formatDate(nextDay.date),
                href: '/parent/calendar',
              }
            : null
        }
      />

      <ParentLauncher allowed={allowed} />

      <div className="grid items-start gap-4 lg:grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))]">
        {/* ---- Column one: is my child attending, and what has been said ---- */}
        <div className="min-w-0 space-y-4 empty:hidden">
          {can('parent_attendance') && (
            <GlassPanel
              tone="success"
              title={
                <Head icon={ClipboardCheck} tone={TONE.success}>
                  Attendance
                </Head>
              }
              description="Attendance this month, as marked by the class teacher."
              more={{ href: '/parent/attendance', label: 'View details' }}
            >
              <div className="flex flex-wrap items-center justify-center gap-5 sm:justify-start">
                <AttendanceRing percent={attendancePercent} />
                <ul className="min-w-40 flex-1 space-y-2 text-sm">
                  <Tally tone="bg-success-strong" label="Present" value={present} />
                  <Tally tone="bg-destructive" label="Absent" value={absent} />
                  <Tally tone="bg-warning-strong" label="Leave" value={onLeave} />
                  {/* The ring's own denominator, so a parent can check the
                      percentage against it. It read "Days marked" and showed
                      `marked.length`, which includes the days the school was
                      closed — a figure the ring does not divide by, offered
                      directly underneath the ring as though it did. */}
                  <li className="flex items-center justify-between gap-3 border-t pt-2">
                    <span className="text-muted-foreground">School days</span>
                    <span className="font-semibold tabular-nums">{schoolDays}</span>
                  </li>
                </ul>
              </div>
            </GlassPanel>
          )}

          {can('parent_notices') && (
            <GlassPanel
              tone="primary"
              title={
                <Head icon={Megaphone} tone={TONE.primary}>
                  Recent notices
                </Head>
              }
              description="Notices the school has shared with families."
              more={{ href: '/parent/notices', label: 'All notices' }}
            >
              {noticeRows.length === 0 ? (
                <Empty>Nothing on the board yet.</Empty>
              ) : (
                <ul className="divide-y">
                  {noticeRows.map((row) => (
                    <li key={row.id}>
                      <Link
                        href="/parent/notices"
                        className="-mx-2 flex items-center gap-2.5 rounded-md px-2 py-2 transition-colors hover:bg-accent/40"
                      >
                        {/* Filled means unread. The board itself marks a notice
                            read when it is opened, so this dot goes out on its
                            own rather than needing a second thing to maintain. */}
                        <span
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            readIds.has(row.id) ? 'bg-muted-foreground/35' : 'bg-primary',
                          )}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1 truncate text-sm">{row.title}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {row.sent_at ? formatDate(row.sent_at) : '—'}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </GlassPanel>
          )}
        </div>

        {/* ---- Column two: do I owe anything, and how is she doing ---- */}
        <div className="min-w-0 space-y-4 empty:hidden">
          {can('parent_fees') && (
            <GlassPanel
              tone="warning"
              title={
                <Head icon={Wallet} tone={TONE.warning}>
                  Fees
                </Head>
              }
              description="See fees due and payments made."
              more={{ href: '/parent/fees', label: 'All challans and receipts' }}
            >
              <div className="space-y-4">
                <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border bg-background/60 p-3.5">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">Total due</p>
                    <p className="text-2xl font-bold tabular-nums">
                      {formatCurrency(outstanding)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {outstanding === 0
                        ? 'Nothing due right now'
                        : overdue > 0
                          ? `${overdue} challan${overdue === 1 ? '' : 's'} past its due date`
                          : `${openChallans.length} challan${openChallans.length === 1 ? '' : 's'} open`}
                    </p>
                  </div>
                  {/* A link, not a payment. The checkout is raised on
                      `/parent/fees`, where the amount is confirmed against the
                      account before anything is charged — a Pay button that
                      started an order from a summary card would be charging
                      against a figure the family never saw itemised.

                      `!isReadOnlyYear` for the same reason that page gates its
                      own Pay online button: a challan belonging to a session the
                      child has been promoted out of, or has not started, is not
                      a thing to collect money against — and the banner above
                      this card has just promised the family that nothing here
                      can be acted on. */}
                  {outstanding > 0 && !session.isReadOnlyYear && (
                    <Button asChild size="sm">
                      <Link href="/parent/fees">
                        <CreditCard className="size-4" aria-hidden />
                        Pay now
                      </Link>
                    </Button>
                  )}
                </div>

                <dl className="grid grid-cols-3 2xl:grid-fill-3 divide-x text-center">
                  <Split label="Paid" value={formatCurrency(paid)} hint={`${paidRows.length} receipt${paidRows.length === 1 ? '' : 's'}`} ink="text-success-strong" />
                  <Split label="Pending" value={formatCurrency(outstanding)} hint={`${openChallans.length} challan${openChallans.length === 1 ? '' : 's'}`} ink="text-destructive" />
                  <Split label="Billed" value={formatCurrency(paid + outstanding)} hint="this account" ink="" />
                </dl>
              </div>
            </GlassPanel>
          )}

          {can('parent_results') && (
            <GlassPanel
              tone="info"
              title={
                <Head icon={GraduationCap} tone={TONE.info}>
                  Latest results
                </Head>
              }
              description={latestExam ? latestExam.name : 'Marks the school has released.'}
              more={{ href: '/parent/results', label: 'Full report card' }}
            >
              {!latestExam ? (
                <Empty>
                  The school has yet to share the results. Check here after the school shares them.
                </Empty>
              ) : (
                <ul className="divide-y">
                  {latestExam.lines.map((line, index) => (
                    <li
                      key={`${line.subject_label}-${index}`}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <span className="min-w-0 truncate text-sm">{line.subject_label}</span>
                      <span className="flex shrink-0 items-center gap-2">
                        {line.is_absent ? (
                          <Badge variant="destructive">Absent</Badge>
                        ) : Number(line.max_marks) === 0 ? (
                          /* Co-scholastic: graded, never out of a number, so
                             0352 hands it over with `max_marks` nought. "0 / 0"
                             for Art & Craft is worse than the grade alone. */
                          <span className="text-sm font-semibold">{line.grade ?? '—'}</span>
                        ) : (
                          <>
                            <span className="text-sm font-semibold tabular-nums">
                              {Number(line.marks_obtained ?? 0)}
                              <span className="font-normal text-muted-foreground">
                                /{Number(line.max_marks)}
                              </span>
                            </span>
                            {line.grade && <Badge variant="secondary">{line.grade}</Badge>}
                          </>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </GlassPanel>
          )}
        </div>

        {/* ---- Column three: what is coming, and what just happened ---- */}
        <div className="min-w-0 space-y-4 empty:hidden">
          {can('parent_calendar') && (
            <GlassPanel
              tone="info"
              title={
                <Head icon={CalendarDays} tone={TONE.info}>
                  Upcoming
                </Head>
              }
              description="Holidays, exams and events the school has published."
              more={{ href: '/parent/calendar', label: 'View calendar' }}
            >
              {upcoming.length === 0 ? (
                <Empty>Nothing on the calendar from here on.</Empty>
              ) : (
                <ul className="space-y-1.5">
                  {upcoming.map((row) => (
                    <li key={row.id}>
                      <Link
                        href="/parent/calendar"
                        className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent/40"
                      >
                        {/* The date as a block, the way a calendar app puts it:
                            the day is the thing being scanned for, so it gets
                            the weight and the month goes underneath it. */}
                        <span className="flex size-11 shrink-0 flex-col items-center justify-center rounded-xl bg-muted leading-none">
                          <span className="text-sm font-bold tabular-nums">
                            {row.start_date.slice(8, 10)}
                          </span>
                          <span className="text-[10px] text-muted-foreground uppercase">
                            {new Date(`${row.start_date}T00:00:00Z`).toLocaleDateString('en-IN', {
                              month: 'short',
                              timeZone: 'UTC',
                            })}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{row.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {row.start_date === row.end_date
                              ? row.closes_school
                                ? 'School closed'
                                : 'All day'
                              : `${formatDate(row.start_date)} – ${formatDate(row.end_date)}`}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </GlassPanel>
          )}

          {can('parent_chat') && (
            <section className="relative overflow-hidden rounded-2xl border bg-linear-to-br from-primary/15 via-primary/5 to-transparent p-4">
              <span className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
                <MessageCircle className="size-4.5" aria-hidden />
              </span>
              <p className="mt-2.5 text-sm font-semibold">Need help?</p>
              <p className="text-sm text-muted-foreground">
                Send a message to the teacher or school office. Look for their reply in the same chat.
              </p>
              <Button asChild size="sm" className="mt-3">
                <Link href="/parent/chat">
                  <MessageCircle className="size-4" aria-hidden />
                  Open chat
                </Link>
              </Button>
            </section>
          )}

          {activity.length > 0 && (
            <GlassPanel
              tone="neutral"
              title={
                <Head icon={Clock} tone={TONE.neutral}>
                  Recent activity
                </Head>
              }
              description="Recent activity on this account."
            >
              <ul className="space-y-2.5">
                {activity.map((row, index) => (
                  <li key={`${row.title}-${index}`}>
                    <Link
                      href={row.href}
                      className="-mx-2 flex items-start gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-accent/40"
                    >
                      <span
                        className={cn(
                          'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg',
                          row.tone,
                        )}
                      >
                        <row.icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{row.title}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {row.hint}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </GlassPanel>
          )}
        </div>
      </div>

      {/* The three counts a family is most likely to have to DO something about,
          on the way out of the page — a footer that is a to-do list rather than
          decoration. It renders only when one of them is non-zero, so a family
          with nothing outstanding is not handed a row of noughts.

          And never in another year: "waiting on you" is a call to act, and
          nothing in a session the child has left or not yet started can be
          acted on. The figures are still readable on the pages themselves,
          under the banner that explains why they are settled. */}
      {!session.isReadOnlyYear &&
        (pendingLeave > 0 || pendingDocuments > 0 || overdue > 0) && (
        <section className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border bg-card p-4 text-sm">
          <span className="flex items-center gap-2 font-semibold">
            <Sparkles className="size-4 text-primary" aria-hidden />
            Waiting on you
          </span>
          {overdue > 0 && can('parent_fees') && (
            <Link href="/parent/fees" className="text-destructive hover:underline">
              {overdue} overdue challan{overdue === 1 ? '' : 's'}
            </Link>
          )}
          {pendingLeave > 0 && can('parent_leave') && (
            <Link href="/parent/leave" className="hover:underline">
              {pendingLeave} leave request{pendingLeave === 1 ? '' : 's'} awaiting a decision
            </Link>
          )}
          {pendingDocuments > 0 && can('parent_documents') && (
            <Link href="/parent/documents" className="hover:underline">
              {pendingDocuments} document{pendingDocuments === 1 ? '' : 's'} the office still needs
            </Link>
          )}
        </section>
      )}

      {session.children.length > 1 && (
        <GlassPanel
          title={`Your ${session.children.length} children`}
          description="Tap the child’s name at the top to choose another child."
        >
          <ul className="divide-y">
            {session.children.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm">
                    {fullName(row.first_name, row.last_name)}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[row.class_name, row.section].filter(Boolean).join(' · ') || 'Student'}
                  </span>
                </span>
                {row.id === child.id && <Badge variant="secondary">Showing</Badge>}
              </li>
            ))}
          </ul>
        </GlassPanel>
      )}
    </>
  );
}

function Tally({ tone, label, value }: { tone: string; label: string; value: number }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2 text-muted-foreground">
        <span className={cn('size-2 rounded-full', tone)} aria-hidden />
        {label}
      </span>
      <span className="font-semibold tabular-nums">{value}</span>
    </li>
  );
}

function Split({
  label,
  value,
  hint,
  ink,
}: {
  label: string;
  value: string;
  hint: string;
  ink: string;
}) {
  return (
    <div className="min-w-0 px-1">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('truncate text-sm font-semibold tabular-nums', ink)}>{value}</dd>
      <dd className="truncate text-[11px] text-muted-foreground">{hint}</dd>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex h-full min-h-20 items-center justify-center py-4 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}
