'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarOff,
  ClipboardList,
  Palmtree,
  LayoutGrid,
  Loader2,
  LockKeyhole,
  MessageSquarePlus,
  Rows3,
  Save,
  Search,
  TriangleAlert,
  Undo2,
} from '@/components/icon-set';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states';
import {
  closeDay,
  loadMarkedDays,
  loadRegister,
  loadCalendarLeaveDay,
  markStudentHoliday,
  saveAttendance,
  type RegisterRow,
} from '@/features/attendance/actions';
import {
  ActionBar,
  CountPill,
  customOption,
  DayPicker,
  LeaveRail,
  MARK_TONE,
  MarkAllMenu,
  MarkLayout,
  markOptions,
  PersonAvatar,
  PersonChip,
  STATUS_TRACK,
  StatusChoice,
  type LeaveNote,
  type MarkOption,
  type MarkTone,
} from '@/features/attendance/mark-ui';
import { attendanceCredit, formatDays, type CustomStatus } from '@/features/attendance/status-types';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { AttendanceStatus } from '@/types/database';

/**
 * The children's register for one day.
 *
 * ── Why there are two ways to fill it in ───────────────────────────────────
 * The list — a row per child with four statuses — is the honest shape of the
 * record and the wrong shape for the act. A teacher marks from a room where
 * fifty-eight of sixty are sitting in front of them; the work is naming the two
 * who are not, and the list makes them scroll past fifty-eight rows to do it.
 *
 * So Quick mode is the default: every child starts present, and marking the day
 * is tapping the absentees. The list is still there, one click away, for the
 * day somebody needs late, leave, or a remark against a name. Both write the
 * same rows through the same action — this is a difference in how the answer is
 * given, never in what gets saved.
 */

/**
 * What one child's day can be set to, by hand, on this screen.
 *
 * `holiday` is deliberately not here. It is a statement about the school, not
 * about a child — "Priya was a holiday" is not a sentence — so it is declared
 * for a whole class or a whole school by the button in the action bar, never
 * picked per row. A child who DOES carry a holiday mark still shows it: the
 * counter strip below grows a sixth pill and the row prints a read-only chip,
 * because a status the screen cannot display is a status the teacher will
 * overwrite without knowing it was there.
 */
const STATUSES: AttendanceStatus[] = ['present', 'absent', 'late', 'leave'];

/**
 * A child's mark as the screen holds it: the status every report reads, and
 * which of the school's own names (0627) was picked, if any.
 */
interface Mark {
  status: AttendanceStatus;
  typeId: string | null;
}

/** A counter filter on one of the school's own statuses, kept apart from the built-in ones. */
const TYPE_FILTER = 'type:';

const ANY_SECTION = '__any__';

/**
 * Roll number if the class has them, admission number if not — and the section
 * in front of it when the register is showing more than one.
 *
 * Roll numbers restart at 1 in every section, so "All sections" on a class with
 * an A and a B put two children called "Roll 1" next to each other, two called
 * "Roll 2" after them, and nothing on either card to say which was which. On
 * the one screen whose whole purpose is naming the two children who are not in
 * the room, that is the wrong thing to be ambiguous about.
 */
function metaFor(row: RegisterRow, showSection: boolean): string | null {
  const identity = row.roll_no !== null ? `Roll ${row.roll_no}` : row.admission_no;
  if (!showSection || !row.section) return identity;
  return identity ? `${row.section} · ${identity}` : row.section;
}

export function AttendanceRegister({
  sessionId,
  classes,
  sectionsByClass,
  canEdit,
  date,
  onDateChange,
  today,
  initialClass,
  initialSection,
  statusTypes,
}: {
  /**
   * Fixed by the sidebar's academic year, not chosen here. It used to be a
   * select on this card, which could be pointed at a year whose classes were
   * never loaded — leaving a register with a session from one year and a class
   * list from another.
   */
  sessionId: string;
  classes: string[];
  sectionsByClass: Record<string, string[]>;
  canEdit: boolean;
  /** Owned by the shell, so switching to the staffroom keeps the day. */
  date: string;
  onDateChange: (next: string) => void;
  today: string;
  /**
   * Which register to open on, already validated against this year's classes
   * by the page that read it off `?class=`/`?section=`. Null is "the first
   * class", which is every visit that did not arrive from a link.
   */
  initialClass?: string | null;
  initialSection?: string | null;
  /**
   * The school's own statuses — On Duty, Medical… (0627). Archived ones are
   * included so a day marked with one still shows its name; only the active
   * ones are offered.
   */
  statusTypes: CustomStatus[];
}) {
  /*
   * Seeded, not synchronised. The attendance dashboard links straight at a
   * named register, and opening the first class instead meant a Save on this
   * screen wrote a fabricated day for a class the teacher never asked for.
   * Once the screen is open the select owns the choice — re-reading the URL on
   * every render would fight the teacher's next click.
   */
  const [className, setClassName] = useState(initialClass ?? classes[0] ?? '');
  const [section, setSection] = useState(initialSection ?? ANY_SECTION);

  const [quick, setQuick] = useState(true);
  const [search, setSearch] = useState('');
  /**
   * A counter that has been clicked. Null is "show the whole roll". A built-in
   * status, or `type:<id>` for one of the school's own.
   */
  const [only, setOnly] = useState<string | null>(null);

  /**
   * Unsaved edits, keyed by student. Keeping them separate from the fetched
   * register means the displayed status is derived at render time — no effect
   * has to copy server data into local state when the selection changes.
   */
  const [overrides, setOverrides] = useState<Record<string, Mark | undefined>>({});
  /** Same idea for the note beside a name; `''` is a deliberate erasure. */
  const [remarks, setRemarks] = useState<Record<string, string | undefined>>({});
  /** The row whose remark box is open. Only one at a time — it is an aside. */
  const [remarkFor, setRemarkFor] = useState<string | null>(null);

  const [closing, setClosing] = useState(false);
  /** The holiday confirmation, and how wide a claim it is about to make. */
  const [holidayOpen, setHolidayOpen] = useState(false);
  const [holidayScope, setHolidayScope] = useState<'school' | 'class'>('school');
  const [pending, startTransition] = useTransition();

  /*
   * A school-wide holiday writes into classes this register is not showing, so
   * the month grid's dots — which are cached per class under their own key —
   * would keep saying "not marked" for every one of them until the page was
   * reloaded. Invalidating the whole family is cheaper than being wrong about
   * eleven classes.
   */
  const queryClient = useQueryClient();

  const sectionOptions = sectionsByClass[className] ?? [];

  /*
   * Whether a roll number on this screen is ambiguous on its own: the filter is
   * showing every section AND the class actually has more than one. A class
   * with a single section needs no prefix — there is nothing to tell apart.
   */
  const showSection = section === ANY_SECTION && sectionOptions.length > 1;

  const query = useQuery({
    queryKey: ['attendance-register', sessionId, className, section, date],
    enabled: Boolean(sessionId && className),
    queryFn: async () => {
      const result = await loadRegister({
        academic_session_id: sessionId,
        class_name: className,
        section: section === ANY_SECTION ? null : section,
        date,
      });
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
  });

  /**
   * The school calendar's say on this day. A class on leave — the whole
   * school's, or its own — has no register: the roll is shown as it stands,
   * nothing on it can be changed, and Save is not offered. The save action
   * refuses the same day on its own account.
   */
  const leaveQuery = useQuery({
    queryKey: ['attendance-register-leave', sessionId, className, date],
    enabled: Boolean(sessionId && className),
    queryFn: async () => {
      const result = await loadCalendarLeaveDay({
        academic_session_id: sessionId,
        class_name: className,
        date,
      });
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
  });
  const leaveDay = leaveQuery.data ?? null;
  /** Whether this screen may change the register right now. */
  const marking = canEdit && !leaveDay;

  // Changing the selection invalidates any pending edits, because the query key
  // — and therefore the roll — has changed.
  const registerKey = `${sessionId}|${className}|${section}|${date}`;
  const [lastKey, setLastKey] = useState(registerKey);
  if (lastKey !== registerKey) {
    setLastKey(registerKey);
    if (Object.keys(overrides).length > 0) setOverrides({});
    if (Object.keys(remarks).length > 0) setRemarks({});
    setRemarkFor(null);
  }

  const rows: RegisterRow[] = useMemo(
    () =>
      (query.data ?? []).map((row) => {
        const override = overrides[row.student_id];
        // On a calendar leave day an unanswered child is not "present" — the
        // server's quick-mode default — but off, as the day is. Shown only:
        // nothing can be saved on that day.
        const status = override?.status ?? (leaveDay && !row.existing ? 'holiday' : row.status);
        return {
          ...row,
          status,
          status_type_id: override ? override.typeId : row.status_type_id,
          remark: remarks[row.student_id] ?? row.remark,
        };
      }),
    [query.data, overrides, remarks, leaveDay],
  );

  /** Every status the school has named, archived or not, for naming a marked day. */
  const typeById = useMemo(
    () => new Map(statusTypes.map((type) => [type.id, type])),
    [statusTypes],
  );
  /** What a row can be set to, and what "mark all" offers. */
  const options = useMemo(() => markOptions(STATUSES, statusTypes), [statusTypes]);

  const alreadyMarked = rows.some((row) => row.existing);
  /** The children marked away, in roll order — read back above Quick mode's grid. */
  const absentees = rows.filter((row) => row.status === 'absent');
  /** Nobody has answered for these yet — what closing the day turns into absences. */
  const unanswered = rows.filter((row) => !row.existing).length;

  /**
   * In Quick mode an untouched roll is still an answer waiting to be given.
   *
   * The banner promises that everyone starts present and the rest are recorded
   * for you, so a class where genuinely nobody is away has nothing to tap and
   * would, under a strictly "has the user changed something" rule, leave Save
   * greyed out — the one day it should be a single click. Detailed mode keeps
   * the stricter rule, because it makes no such promise: there, an untouched
   * row means nobody has said anything about that child yet.
   */
  // Not on a leave day: nobody is waiting to be recorded present.
  const implicit = quick && marking ? unanswered : 0;
  const dirty =
    Object.keys(overrides).length > 0 || Object.keys(remarks).length > 0 || implicit > 0;

  /** What the roll is filtered down to. The counters still count everybody. */
  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (only?.startsWith(TYPE_FILTER)) {
        if (row.status_type_id !== only.slice(TYPE_FILTER.length)) return false;
      } else if (only && row.status !== only) {
        return false;
      }
      if (!needle) return true;
      return (
        row.name.toLowerCase().includes(needle) ||
        (row.admission_no ?? '').toLowerCase().includes(needle) ||
        String(row.roll_no ?? '').includes(needle)
      );
    });
  }, [rows, only, search]);

  function setMark(studentId: string, mark: Mark) {
    setOverrides((current) => ({ ...current, [studentId]: mark }));
  }

  function markOf(option: MarkOption): Mark {
    return { status: option.status as AttendanceStatus, typeId: option.typeId };
  }

  /**
   * The row's choices: everything on offer, plus an archived status this child
   * is already marked with — so the row still says what the day is rather than
   * showing no choice selected at all.
   */
  function optionsFor(row: RegisterRow): MarkOption[] {
    const held = row.status_type_id ? typeById.get(row.status_type_id) : undefined;
    return held && !held.isActive ? [...options, customOption(held)] : options;
  }

  function setRemark(studentId: string, value: string) {
    setRemarks((current) => ({ ...current, [studentId]: value }));
  }

  /**
   * One tap, in the order a teacher actually needs.
   *
   * Present ⇄ absent for almost everybody. A child the school has already
   * agreed is away starts on leave and cycles through absent back to it, so
   * the approved leave is never lost by a stray tap — it takes three to
   * discard it and one to get it back.
   */
  function cycle(row: RegisterRow) {
    const next: AttendanceStatus =
      row.leave?.status === 'approved'
        ? row.status === 'leave'
          ? 'absent'
          : row.status === 'absent'
            ? 'present'
            : 'leave'
        : row.status === 'present'
          ? 'absent'
          : 'present';
    // A tap answers with a built-in status. A child on "On Duty" taps to
    // absent like any other present child, and back to plain present.
    setMark(row.student_id, { status: next, typeId: null });
  }

  /**
   * Applies to the filtered view, so "mark all present" after filtering to
   * absent is honest — and so is "mark all On Duty" after searching for the
   * five children who went to the meet.
   */
  function markAll(option: MarkOption) {
    const mark = markOf(option);
    setOverrides((current) => ({
      ...current,
      ...Object.fromEntries(shown.map((row) => [row.student_id, mark])),
    }));
  }

  function save() {
    if (rows.length === 0) return;
    startTransition(async () => {
      const result = await saveAttendance({
        academic_session_id: sessionId,
        class_name: className,
        section: section === ANY_SECTION ? null : section,
        date,
        entries: rows.map((row) => ({
          student_id: row.student_id,
          status: row.status,
          status_type_id: row.status_type_id,
          remark: row.remark,
        })),
      });
      if (toastResult(result, `Register saved for ${className}.`)) {
        setOverrides({});
        setRemarks({});
        setRemarkFor(null);
        await query.refetch();
      }
    });
  }

  const counts = rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = (acc[row.status] ?? 0) + 1;
    return acc;
  }, {});

  /**
   * The school's own statuses in use today, counted on their own as well.
   *
   * The built-in counters still include them — an On Duty child is in the
   * Present pill, because that is what the percentage beside it counts — and
   * these say how many of those were which name.
   */
  const typeCounts = rows.reduce<Map<string, number>>((acc, row) => {
    if (row.status_type_id) acc.set(row.status_type_id, (acc.get(row.status_type_id) ?? 0) + 1);
    return acc;
  }, new Map());

  /** "present" → "Present"; "type:<id>" → "On Duty". For the "showing … only" chip. */
  function filterLabel(key: string): string {
    if (key.startsWith(TYPE_FILTER)) {
      return typeById.get(key.slice(TYPE_FILTER.length))?.name ?? 'that status';
    }
    return MARK_TONE[key as MarkTone]?.label ?? key;
  }

  /**
   * Present and late both count as attendance, the same arithmetic the month
   * prints — and a half-day status counts half (0630). The value comes from
   * the status itself rather than the row's stored `day_value`, because an
   * unsaved pick has no stored value yet and the trigger writes exactly this.
   */
  const attending = rows.reduce((sum, row) => {
    const type = row.status_type_id ? typeById.get(row.status_type_id) : undefined;
    const value = type && type.attendanceValue < 1 ? type.attendanceValue : null;
    return sum + attendanceCredit(row.status, value);
  }, 0);
  /** Whether any child on the roll is a part day — the figure is then worth explaining. */
  const partDays = rows.filter((row) => {
    const type = row.status_type_id ? typeById.get(row.status_type_id) : undefined;
    return Boolean(type && type.attendanceValue > 0 && type.attendanceValue < 1);
  }).length;
  const holidays = counts.holiday ?? 0;
  /**
   * Holidays leave the denominator, exactly as `attendance_month_facts` and the
   * monthly register already do — otherwise a declared holiday reads as 0%
   * attendance on this screen and 100% of nothing on the printed one, and the
   * teacher gets to decide which of the two numbers to believe.
   */
  const counted = rows.length - holidays;
  const percent = counted > 0 ? Math.round((attending / counted) * 100) : null;

  /**
   * The pills, which are also the filter. Holiday joins them only on a day
   * that has one — an always-present pill reading 0 on every ordinary morning
   * is a sixth column of noise for a state most days never reach.
   */
  const counterTones: MarkTone[] = [
    ...(STATUSES as MarkTone[]),
    ...(holidays > 0 ? (['holiday'] as MarkTone[]) : []),
  ];

  const leaveNotes: LeaveNote[] = useMemo(
    () =>
      rows
        .filter((row) => row.leave)
        .map((row) => ({
          id: row.leave!.id,
          person: row.name,
          meta: [className, row.section].filter(Boolean).join(' · ') || null,
          status: row.leave!.status,
          leaveType: row.leave!.leave_type,
          startDate: row.leave!.start_date,
          endDate: row.leave!.end_date,
          reason: row.leave!.reason,
        })),
    [rows, className],
  );

  const roll = (
    <>
      {query.isPending && className ? (
        <LoadingState label="Loading register…" />
      ) : query.isError ? (
        <ErrorState
          title="The register could not be loaded"
          description={query.error.message}
          onRetry={() => query.refetch()}
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No students in this class"
          description={
            className
              ? 'Enrol students into this class and section, then mark their attendance.'
              : 'Pick a class to load its register.'
          }
        />
      ) : (
        <>
          {/* ---------------------------------------------------------------- */}
          {/* The counters, which are also the filter                          */}
          {/* ---------------------------------------------------------------- */}
          <div
            className={cn(
              'grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-fill-3',
              holidays > 0 ? 'lg:grid-cols-6 2xl:grid-fill-6' : 'lg:grid-cols-5 2xl:grid-fill-5',
            )}
          >
            {counterTones.map((status) => (
              <CountPill
                key={status}
                tone={status}
                label={MARK_TONE[status].label}
                value={counts[status] ?? 0}
                active={only === status}
                onClick={() => setOnly(only === status ? null : status)}
              />
            ))}
            <div
              className="flex items-center gap-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-3 py-2 text-xs font-medium text-muted-foreground"
              title={
                partDays > 0
                  ? `${formatDays(attending)} of ${counted} days attended — ${partDays} half ${partDays === 1 ? 'day counts' : 'days count'} as half`
                  : undefined
              }
            >
              <span className="truncate">Attendance</span>
              <span
                className={cn(
                  'ml-auto text-sm font-semibold tabular-nums',
                  percent !== null && percent < 75 ? 'text-destructive' : 'text-foreground',
                )}
              >
                {percent === null ? '—' : `${percent}%`}
              </span>
            </div>
          </div>

          {typeCounts.size > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Of which</span>
              {[...typeCounts].map(([id, value]) => {
                const type = typeById.get(id);
                const key = `${TYPE_FILTER}${id}`;
                return (
                  <CountPill
                    key={id}
                    tone={(type?.countsAs ?? 'unmarked') as MarkTone}
                    label={type?.name ?? 'A removed status'}
                    value={value}
                    active={only === key}
                    onClick={() => setOnly(only === key ? null : key)}
                  />
                );
              })}
            </div>
          )}

          <ActionBar
            left={
              <>
                {only && (
                  <Button size="sm" variant="ghost" onClick={() => setOnly(null)}>
                    <Undo2 className="size-4" aria-hidden />
                    Showing {filterLabel(only).toLowerCase()} only
                  </Button>
                )}
                {alreadyMarked && <Badge variant="secondary">Already marked</Badge>}
                {dirty && (
                  <Badge variant="warning">
                    {Math.max(implicit, Object.keys({ ...overrides, ...remarks }).length)} unsaved
                  </Badge>
                )}
              </>
            }
            right={
              canEdit && (
                <>
                  <MarkAllMenu
                    options={options}
                    count={shown.length}
                    onMark={markAll}
                    settingsHref="/settings/attendance/student-statuses"
                    disabled={pending || !marking}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      // Opens on the wider claim, because that is what a
                      // holiday nearly always is. The narrower one is one
                      // click away inside the dialog.
                      setHolidayScope('school');
                      setHolidayOpen(true);
                    }}
                    disabled={pending}
                  >
                    <CalendarOff className="size-4" aria-hidden />
                    Declare a holiday
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setClosing(true)}
                    disabled={pending || unanswered === 0 || !marking}
                    title={
                      leaveDay
                        ? 'On leave on the school calendar — nobody is marked absent'
                        : unanswered === 0
                          ? 'Every child on this roll already has an answer for this day'
                          : undefined
                    }
                  >
                    <LockKeyhole className="size-4" aria-hidden />
                    Close the day
                  </Button>
                  <Button size="sm" onClick={save} disabled={!dirty || pending || !marking}>
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Save className="size-4" aria-hidden />
                    )}
                    Save register
                  </Button>
                </>
              )
            }
          />

          {/*
            Who is down as away, by name — the list a teacher reads back before
            saving, and the whole of what Quick mode asked for. The Absent
            counter filters the roll to them too, but that hides everyone else;
            this says it without taking the grid away. The phone's register
            prints the same line.
          */}
          {quick && absentees.length > 0 && (
            <p className="text-xs text-muted-foreground">
              <span className="font-semibold text-destructive">Absent:</span>{' '}
              {absentees
                .map((row) => (row.roll_no !== null ? `${row.name} (${row.roll_no})` : row.name))
                .join(', ')}
            </p>
          )}

          {shown.length === 0 ? (
            <EmptyState
              icon={Search}
              title="Nobody matches"
              description="No child on this roll matches the search or the filter."
            />
          ) : quick ? (
            /* ------------------------------------------------------------ */
            /* Quick: tap the ones who are not here                         */
            /* ------------------------------------------------------------ */
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
              {shown.map((row) => (
                <PersonChip
                  key={row.student_id}
                  name={row.name}
                  meta={metaFor(row, showSection)}
                  photoUrl={row.photo_url}
                  tone={row.status as MarkTone}
                  statusLabel={
                    row.status_type_id
                      ? (typeById.get(row.status_type_id)?.name ?? undefined)
                      : row.leave && row.status === 'leave'
                        ? row.leave.status === 'approved'
                          ? 'On approved leave'
                          : 'Leave applied'
                        : undefined
                  }
                  badge={
                    <span className="ml-auto flex shrink-0 items-center gap-1">
                      {row.has_allergy && (
                        <TriangleAlert
                          className="size-3.5 text-warning-strong"
                          aria-label="Has an allergy on file"
                        />
                      )}
                      {row.leave && (
                        <span
                          className="rounded bg-background/60 px-1 text-[0.6rem] font-semibold"
                          title={`${row.leave.leave_type} — ${row.leave.status}`}
                        >
                          {row.leave.status === 'approved' ? 'LV' : 'LV?'}
                        </span>
                      )}
                      {row.remark && (
                        <MessageSquarePlus className="size-3.5" aria-label="Has a remark" />
                      )}
                    </span>
                  }
                  disabled={!marking}
                  onClick={() => marking && cycle(row)}
                />
              ))}
            </div>
          ) : (
            /* ------------------------------------------------------------ */
            /* Detailed: the full four statuses, punches, and remarks        */
            /* ------------------------------------------------------------ */
            <Card>
              <CardContent className="p-0">
                <ul className="divide-y">
                  {shown.map((row, index) => (
                    <li key={row.student_id} className="px-4 py-3">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="w-6 shrink-0 text-sm tabular-nums text-muted-foreground">
                            {row.roll_no ?? index + 1}
                          </span>
                          <PersonAvatar name={row.name} photoUrl={row.photo_url} />
                          <div className="min-w-0">
                            <p className="flex items-center gap-1.5 truncate font-medium">
                              {row.name}
                              {row.has_allergy && (
                                <TriangleAlert
                                  className="size-3.5 shrink-0 text-warning-strong"
                                  aria-label="Has an allergy on file — check the health card"
                                />
                              )}
                              {row.leave && (
                                <span
                                  className={cn(
                                    'shrink-0 rounded px-1.5 py-0.5 text-[0.65rem] font-medium',
                                    row.leave.status === 'approved'
                                      ? 'bg-info-subtle text-info-strong'
                                      : 'bg-warning-subtle text-warning-foreground',
                                  )}
                                  title={row.leave.reason ?? undefined}
                                >
                                  {row.leave.status === 'approved'
                                    ? `Leave approved · ${row.leave.leave_type}`
                                    : `Leave applied · ${row.leave.leave_type}`}
                                </span>
                              )}
                            </p>
                            <p className="truncate text-xs text-muted-foreground">
                              {metaFor(row, showSection) ?? 'No admission no'}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {marking && (
                            <button
                              type="button"
                              onClick={() =>
                                setRemarkFor(remarkFor === row.student_id ? null : row.student_id)
                              }
                              title="Add a remark for this child on this day"
                              aria-expanded={remarkFor === row.student_id}
                              className={cn(
                                'rounded-md border p-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                row.remark
                                  ? 'border-border bg-muted text-foreground'
                                  : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
                              )}
                            >
                              <MessageSquarePlus className="size-4" aria-hidden />
                              <span className="sr-only">Remark for {row.name}</span>
                            </button>
                          )}

                          {/*
                            Not a fifth button. The row says what it is and the
                            four choices stay live beside it, so a child who
                            came in on the holiday can still be marked present
                            — but nobody can set one child to "holiday", and
                            nobody overwrites a holiday without seeing it.
                          */}
                          {row.status === 'holiday' && (
                            <span
                              className={cn(
                                'rounded-md border px-2.5 py-1 text-xs font-medium',
                                MARK_TONE.holiday.solid,
                              )}
                              title="The school was declared shut on this day"
                            >
                              {MARK_TONE.holiday.label}
                            </span>
                          )}

                          <div
                            className={STATUS_TRACK}
                            role="radiogroup"
                            aria-label={`Attendance for ${row.name}`}
                          >
                            {optionsFor(row).map((option) => (
                              <StatusChoice
                                key={option.key}
                                option={option}
                                active={
                                  option.typeId
                                    ? row.status_type_id === option.typeId
                                    : !row.status_type_id && row.status === option.status
                                }
                                disabled={!marking}
                                onSelect={() => setMark(row.student_id, markOf(option))}
                              />
                            ))}
                          </div>
                        </div>
                      </div>

                      {/*
                        The remark sits under the name rather than in a dialog.
                        It is one line about one child on one day — a modal for
                        it would cost two clicks to open and two to leave, for a
                        sentence that is usually four words long.
                      */}
                      {(remarkFor === row.student_id || row.remark) && (
                        <div className="mt-2.5 pl-[4.5rem]">
                          {remarkFor === row.student_id ? (
                            <Input
                              autoFocus
                              value={row.remark ?? ''}
                              maxLength={200}
                              placeholder="Why — “went home ill after lunch”"
                              onChange={(event) => setRemark(row.student_id, event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === 'Escape') {
                                  setRemarkFor(null);
                                }
                              }}
                              onBlur={() => setRemarkFor(null)}
                              className="h-8 max-w-lg text-sm"
                            />
                          ) : (
                            <p className="text-xs text-muted-foreground italic">“{row.remark}”</p>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------------------ */}
      {/* Which roll, and how to fill it in                                   */}
      {/* ------------------------------------------------------------------ */}
      <Card>
        {/*
          Columns no narrower than the day picker, which cannot shrink below
          about 15.5rem (two arrows and a date). Five equal columns squeezed it
          to ~12rem on a laptop and its "next day" arrow lay over Class; this
          fits as many full-width columns as the card has room for and wraps
          the rest to the next line instead.
        */}
        <CardContent className="grid grid-cols-[repeat(auto-fit,minmax(min(15.5rem,100%),1fr))] gap-4">
          {/*
            The day sits first, and it is a calendar rather than a bare date
            field: its dots say which days of the month already have a register
            and which do not, for this class — the one question the register
            itself can never answer.
          */}
          <DayPicker
            date={date}
            onChange={onDateChange}
            today={today}
            queryKey={`${sessionId}|${className}|${section}`}
            loadMonth={async (month) => {
              if (!className) return null;
              const result = await loadMarkedDays({
                academic_session_id: sessionId,
                class_name: className,
                section: section === ANY_SECTION ? null : section,
                month,
              });
              return result.ok ? result.data : null;
            }}
          />

          <div className="space-y-2">
            <Label htmlFor="att-class">Class</Label>
            <Select
              value={className}
              onValueChange={(value) => {
                setClassName(value);
                setSection(ANY_SECTION);
              }}
            >
              <SelectTrigger id="att-class" className="w-full">
                <SelectValue placeholder="Pick a class" />
              </SelectTrigger>
              <SelectContent>
                {classes.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="att-section">Section</Label>
            <Select
              value={section}
              onValueChange={setSection}
              disabled={sectionOptions.length === 0}
            >
              <SelectTrigger id="att-section" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY_SECTION}>All sections</SelectItem>
                {sectionOptions.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="att-search">Find a child</Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="att-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Name, roll or admission no"
                className="pl-8"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>How to mark</Label>
            <div
              className="inline-flex h-9 w-full items-center rounded-md border border-border bg-surface p-1"
              role="radiogroup"
              aria-label="Marking mode"
            >
              {[
                { value: true, label: 'Quick', icon: LayoutGrid, hint: 'Tap only the absentees' },
                { value: false, label: 'Detailed', icon: Rows3, hint: 'Late, leave and remarks' },
              ].map((mode) => (
                <button
                  key={mode.label}
                  type="button"
                  role="radio"
                  aria-checked={quick === mode.value}
                  title={mode.hint}
                  onClick={() => setQuick(mode.value)}
                  className={cn(
                    'flex flex-1 items-center justify-center gap-1.5 rounded-sm px-2 py-1 text-xs font-medium transition-colors',
                    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    quick === mode.value
                      ? 'bg-card text-foreground shadow-sm ring-1 ring-border'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <mode.icon className="size-3.5" aria-hidden />
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <MarkLayout
        aside={
          <LeaveRail
            notes={leaveNotes}
            emptyHint="Nobody in this class has a leave request covering this day. Approved and pending applications appear here as soon as they are made."
            href="/students/leave/approvals"
          />
        }
      >
        {leaveDay && (
          <div
            role="status"
            className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive-subtle/50 px-3.5 py-3 text-sm"
          >
            <Palmtree className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold">
                {leaveDay.wholeSchool
                  ? `Leave day — ${leaveDay.name}`
                  : `${className} is on leave — ${leaveDay.name}`}
              </p>
              <p className="text-muted-foreground">
                The school calendar has {leaveDay.wholeSchool ? 'the whole school' : className} on
                leave on {formatDate(date, 'EEEE, d MMMM yyyy')}, so attendance is not taken and
                the day is left out of attendance percentages. To take it, change the leave on the
                school calendar.
                {alreadyMarked &&
                  ' Marks saved before the leave was added still count until “Declare a holiday” turns them into holiday.'}
              </p>
            </div>
          </div>
        )}
        {quick && marking && rows.length > 0 && (
          <p className="rounded-lg border border-dashed border-border bg-surface/60 px-3.5 py-2.5 text-xs text-muted-foreground">
            Everyone starts <strong className="text-foreground">present</strong>. Tap only the
            children who are away, then save — the rest are recorded present for you. Switch to{' '}
            <strong className="text-foreground">Detailed</strong> for late, leave, your school&rsquo;s
            own statuses and remarks.
          </p>
        )}
        {roll}
      </MarkLayout>

      {/*
        Closing the day is what turns an unanswered name into "absent". It is a
        separate act from saving the register because it is a different claim:
        Save records what the teacher marked, and this records that the day is
        over and silence now means something.
      */}
      <ConfirmDialog
        open={closing}
        onOpenChange={setClosing}
        title="Close this day?"
        description={
          <>
            {unanswered} {unanswered === 1 ? 'child' : 'children'} in {className}
            {section === ANY_SECTION ? '' : ` ${section}`} have no answer for {date}. Closing marks
            them absent. Anyone already marked is left exactly as they are, and children admitted
            after this date are skipped.
          </>
        }
        confirmLabel="Close the day"
        onConfirm={async () => {
          const result = await closeDay({
            academic_session_id: sessionId,
            date,
            class_name: className,
            section: section === ANY_SECTION ? null : section,
          });
          if (result.ok) {
            toastResult(
              result,
              result.data.marked > 0
                ? `${result.data.marked} marked absent`
                : 'Everyone already had an answer',
            );
            await query.refetch();
          } else {
            toastResult(result);
          }
          setClosing(false);
        }}
      />

      {/*
        Declaring a holiday is the school speaking, not the teacher: it says
        the gates were shut, which is why it writes across classes this
        register is not showing and why the percentage stops counting the day.
      */}
      <ConfirmDialog
        open={holidayOpen}
        onOpenChange={setHolidayOpen}
        title="Declare this day a holiday?"
        description={
          <span className="block space-y-3">
            <span className="block">
              Every active child{' '}
              {holidayScope === 'school' ? (
                <strong className="text-foreground">in the school</strong>
              ) : (
                <strong className="text-foreground">
                  in {className}
                  {section === ANY_SECTION ? '' : ` ${section}`}
                </strong>
              )}{' '}
              is marked holiday for {formatDate(date, 'EEEE, d MMMM yyyy')}. This day will not
              count in any child&rsquo;s attendance — here or in the monthly register.
            </span>

            <span
              className="flex gap-1 rounded-md border border-border bg-surface p-1"
              role="radiogroup"
              aria-label="How wide the holiday is"
            >
              {(
                [
                  { value: 'school' as const, label: 'The whole school' },
                  {
                    value: 'class' as const,
                    label: `${className}${section === ANY_SECTION ? '' : ` ${section}`} only`,
                  },
                ]
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={holidayScope === option.value}
                  onClick={() => setHolidayScope(option.value)}
                  className={cn(
                    'flex-1 rounded-sm px-2.5 py-1.5 text-xs font-medium transition-colors',
                    'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    holidayScope === option.value
                      ? 'bg-card text-foreground shadow-sm ring-1 ring-border'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {option.label}
                </button>
              ))}
            </span>

            <span className="block text-xs">
              If the register was already filled for this day, it is corrected to holiday.
              If the biometric platform saw a child that day, that record stays as it is &mdash;
              a child who came to school on a holiday is a true record, not a mistake.
              Children who joined the school after this date are skipped.
            </span>
          </span>
        }
        confirmLabel="Declare holiday"
        onConfirm={async () => {
          const result = await markStudentHoliday({
            academic_session_id: sessionId,
            date,
            scope: holidayScope,
            class_name: className,
            section: section === ANY_SECTION ? null : section,
          });
          if (!result.ok) {
            toastResult(result);
            return;
          }

          toastResult(
            result,
            result.data.marked > 0
              ? `${result.data.marked} marked holiday`
              : 'Nothing to mark — every child already had a punch for this day',
          );

          /*
           * Closed BEFORE the register is re-read, not after.
           *
           * `ConfirmDialog` keeps the modal up for as long as this function is
           * running, and re-reading the roll is a second round trip on top of
           * the write. Leaving it up through that is a dialog that sits there
           * for seconds after the toast has already said the day was marked —
           * which reads as a hang, from a control whose button is disabled, on
           * a screen where the obvious response is to declare it again.
           */
          setHolidayOpen(false);
          await Promise.all([
            query.refetch(),
            queryClient.invalidateQueries({ queryKey: ['attendance-month-marks'] }),
          ]);
        }}
      />
    </div>
  );
}
