'use client';

import { useQuery } from '@tanstack/react-query';
import {
  CalendarOff,
  Fingerprint,
  LayoutGrid,
  Loader2,
  MessageSquarePlus,
  Rows3,
  Save,
  Search,
  Undo2,
  UsersRound,
} from '@/components/icon-set';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states';
import {
  fetchStaffDay,
  loadStaffMarkedDays,
  markStaffHoliday,
  saveStaffRegister,
} from '@/features/attendance/staff-actions';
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
import type { CustomStatus } from '@/features/attendance/status-types';
import {
  formatSpan,
  NO_RECORD,
  type StaffDayStatus,
  type StaffMark,
} from '@/features/attendance/staff-marks';
// Types only — erased before the bundle exists, so the `server-only` loader
// they come from never reaches the browser.
import type { StaffDayRow } from '@/features/attendance/staff-register';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The staffroom register for one day, marked the way a class is.
 *
 * ── What this screen is, and what /attendance/staff still is ───────────────
 * That one is the record: punches, spans, clock skew, the month grid, the
 * evidence behind a disputed total. This one is the act — sixty names and the
 * question "who is not in today", in the same shape and the same colours as the
 * children's register a floor above it.
 *
 * ── The one place it differs from the children's register ──────────────────
 * A staff day the terminals recorded is never overwritten from here: the save
 * action drops those rows, and the tile prints the punch time instead of a
 * status you can change. Present typed by hand and present proven by a punch
 * are both `present` in the table, and the difference between them is worth
 * something — it is the difference between the office's word and the door's.
 * So the screen says which it is, everywhere it says present at all.
 */

const STATUSES: StaffDayStatus[] = ['present', 'absent', 'leave', 'holiday'];

/** A staff mark as the screen holds it — see the children's register for the pair. */
interface Mark {
  status: StaffDayStatus;
  typeId: string | null;
}

/** A counter filter on one of the school's own statuses (0627). */
const TYPE_FILTER = 'type:';

/** Employee number and department, whichever exist. */
function metaFor(row: StaffDayRow): string | null {
  return [row.employeeNo, row.department].filter(Boolean).join(' · ') || null;
}

function time(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

export function StaffMarkPanel({
  date,
  canEdit,
  onDateChange,
  today,
  statusTypes,
}: {
  date: string;
  canEdit: boolean;
  onDateChange: (next: string) => void;
  today: string;
  /** The school's own staff statuses (0627), archived ones included for naming old days. */
  statusTypes: CustomStatus[];
}) {
  const [quick, setQuick] = useState(true);
  const [search, setSearch] = useState('');
  /** A built-in mark, or `type:<id>` for one of the school's own statuses. */
  const [only, setOnly] = useState<string | null>(null);

  // `| undefined` is load-bearing: without it an index read is typed as always
  // present, and `overrides[id] ?? fallback` collapses to the override's type —
  // which quietly erases `unmarked` from the union the save path tests for.
  const [overrides, setOverrides] = useState<Record<string, Mark | undefined>>({});
  const [remarks, setRemarks] = useState<Record<string, string | undefined>>({});
  const [remarkFor, setRemarkFor] = useState<string | null>(null);
  const [holidayOpen, setHolidayOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const query = useQuery({
    queryKey: ['staff-register', date],
    queryFn: async () => {
      const result = await fetchStaffDay(date);
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
  });

  const [lastDate, setLastDate] = useState(date);
  if (lastDate !== date) {
    setLastDate(date);
    if (Object.keys(overrides).length > 0) setOverrides({});
    if (Object.keys(remarks).length > 0) setRemarks({});
    setRemarkFor(null);
  }

  const source = useMemo(() => query.data?.rows ?? [], [query.data]);

  /**
   * What an unmarked person falls to while Quick mode is on.
   *
   * This is the whole of the "only mention the absentees" idea, and it is a
   * deliberate exception to the rule the day view states so firmly: normally a
   * staff member with no punch is "no record", never present, because silence
   * from a terminal is not evidence of anything.
   *
   * Quick mode is somebody sitting down and answering for the day — the same
   * act as a teacher marking a class from a room they can see. Nothing is
   * written until they press save, the assertion is stored with their name on
   * it, and Detailed mode leaves silence as silence for anyone who would rather
   * state each day one at a time. An approved leave still wins over the
   * default, because the school already answered for that person.
   */
  function quickDefault(row: StaffDayRow): StaffMark {
    if (row.mark !== NO_RECORD) return row.mark;
    if (row.leave?.status === 'approved') return 'leave';
    return 'present';
  }

  const rows = useMemo(
    () =>
      source.map((row) => {
        const override = overrides[row.staffId];
        return {
          ...row,
          mark: override?.status ?? (quick ? quickDefault(row) : row.mark),
          statusTypeId: override ? override.typeId : row.statusTypeId,
          remark: remarks[row.staffId] ?? row.remark,
        };
      }),
    [source, overrides, remarks, quick],
  );

  const typeById = useMemo(
    () => new Map(statusTypes.map((type) => [type.id, type])),
    [statusTypes],
  );
  const options = useMemo(() => markOptions(STATUSES, statusTypes), [statusTypes]);

  const shown = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (only?.startsWith(TYPE_FILTER)) {
        if (row.statusTypeId !== only.slice(TYPE_FILTER.length)) return false;
      } else if (only && row.mark !== only) {
        return false;
      }
      if (!needle) return true;
      return (
        row.name.toLowerCase().includes(needle) ||
        (row.employeeNo ?? '').toLowerCase().includes(needle) ||
        (row.department ?? '').toLowerCase().includes(needle)
      );
    });
  }, [rows, only, search]);

  const counts = rows.reduce<Record<string, number>>((acc, row) => {
    acc[row.mark] = (acc[row.mark] ?? 0) + 1;
    return acc;
  }, {});

  /** The school's own statuses in use, counted beside the built-in pills that include them. */
  const typeCounts = rows.reduce<Map<string, number>>((acc, row) => {
    if (row.statusTypeId) acc.set(row.statusTypeId, (acc.get(row.statusTypeId) ?? 0) + 1);
    return acc;
  }, new Map());

  function filterLabel(key: string): string {
    if (key.startsWith(TYPE_FILTER)) {
      return typeById.get(key.slice(TYPE_FILTER.length))?.name ?? 'that status';
    }
    return MARK_TONE[key as MarkTone]?.label ?? key;
  }

  /** Rows Quick mode would assert without anybody having touched them. */
  const implicit = quick ? source.filter((row) => row.mark === NO_RECORD).length : 0;
  const dirty =
    Object.keys(overrides).length > 0 || Object.keys(remarks).length > 0 || implicit > 0;

  const punched = rows.filter((row) => row.punches > 0).length;

  function setMark(staffId: string, mark: Mark) {
    setOverrides((current) => ({ ...current, [staffId]: mark }));
  }

  function markOf(option: MarkOption): Mark {
    return { status: option.status as StaffDayStatus, typeId: option.typeId };
  }

  /** Everything on offer, plus an archived status this person is already marked with. */
  function optionsFor(row: StaffDayRow): MarkOption[] {
    const held = row.statusTypeId ? typeById.get(row.statusTypeId) : undefined;
    return held && !held.isActive ? [...options, customOption(held)] : options;
  }

  /** Present ⇄ absent, with approved leave held on to. Mirrors the class register. */
  function cycle(row: StaffDayRow & { mark: StaffMark }) {
    const next: StaffDayStatus =
      row.leave?.status === 'approved'
        ? row.mark === 'leave'
          ? 'absent'
          : row.mark === 'absent'
            ? 'present'
            : 'leave'
        : row.mark === 'present'
          ? 'absent'
          : 'present';
    setMark(row.staffId, { status: next, typeId: null });
  }

  /** Whoever the filter shows, less anybody a terminal already recorded. */
  function markAll(option: MarkOption) {
    const mark = markOf(option);
    setOverrides((current) => ({
      ...current,
      ...Object.fromEntries(
        shown.filter((row) => row.punches === 0).map((row) => [row.staffId, mark]),
      ),
    }));
  }

  function save() {
    // Anybody still genuinely unmarked is left out rather than sent as a status
    // the office never chose. In Quick mode there is nobody in that state; in
    // Detailed mode there usually is, and silence is the correct thing to save.
    const entries = rows
      .filter((row) => row.mark !== NO_RECORD)
      .map((row) => ({
        staff_id: row.staffId,
        status: row.mark as StaffDayStatus,
        status_type_id: row.statusTypeId,
        remark: row.remark,
      }));

    if (entries.length === 0) {
      toast.error('Nothing has been marked yet.');
      return;
    }

    startTransition(async () => {
      const result = await saveStaffRegister({ date, entries });
      // The success sentence depends on the count that comes back, so the toast
      // is raised here rather than passed in ahead of knowing it.
      const data = toastResult(result);
      if (data) {
        toast.success(
          data.skipped > 0
            ? `${data.saved} saved · ${data.skipped} left as the platforms recorded them`
            : `${data.saved} staff marked for the day`,
        );
        setOverrides({});
        setRemarks({});
        setRemarkFor(null);
        await query.refetch();
      }
    });
  }

  const leaveNotes: LeaveNote[] = useMemo(
    () =>
      rows
        .filter((row) => row.leave)
        .map((row) => ({
          id: row.leave!.id,
          person: row.name,
          meta: row.department,
          status: row.leave!.status,
          leaveType: row.leave!.leaveType,
          startDate: row.leave!.startDate,
          endDate: row.leave!.endDate,
          reason: row.leave!.reason,
        })),
    [rows],
  );

  /** "Present · punched 08:42" vs "Present · stated" — the distinction, in words. */
  function statusLabel(row: StaffDayRow & { mark: StaffMark }): string | undefined {
    if (row.statusTypeId && row.punches === 0) {
      const type = typeById.get(row.statusTypeId);
      if (type) return type.name;
    }
    if (row.mark === 'present') {
      return row.punches > 0 ? `Punched in ${time(row.firstIn)}` : 'Present · stated';
    }
    if (row.mark === 'leave' && row.leave) {
      return row.leave.status === 'approved' ? 'On approved leave' : 'Leave applied';
    }
    return undefined;
  }

  const roll = query.isPending ? (
    <LoadingState label="Reading the staffroom…" />
  ) : query.isError ? (
    <ErrorState
      title="The staff register could not be loaded"
      description={query.error.message}
      onRetry={() => query.refetch()}
    />
  ) : rows.length === 0 ? (
    <EmptyState
      icon={UsersRound}
      title="No active staff"
      description="Add staff before their attendance can be recorded."
    />
  ) : (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 2xl:grid-fill-3 lg:grid-cols-5">
        {STATUSES.map((status) => (
          <CountPill
            key={status}
            tone={status as MarkTone}
            label={MARK_TONE[status as MarkTone].label}
            value={counts[status] ?? 0}
            active={only === status}
            onClick={() => setOnly(only === status ? null : (status as MarkTone))}
          />
        ))}
        <CountPill
          tone="unmarked"
          label="No record"
          value={counts[NO_RECORD] ?? 0}
          active={only === 'unmarked'}
          onClick={() => setOnly(only === 'unmarked' ? null : 'unmarked')}
        />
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
            {punched > 0 && (
              <Badge variant="info" className="gap-1">
                <Fingerprint className="size-3" aria-hidden />
                {punched} recorded by a terminal
              </Badge>
            )}
            {dirty && <Badge variant="warning">{implicit + Object.keys(overrides).length} to save</Badge>}
          </>
        }
        right={
          canEdit && (
            <>
              <MarkAllMenu
                options={options}
                count={shown.filter((row) => row.punches === 0).length}
                onMark={markAll}
                settingsHref="/settings/attendance/staff-statuses"
                disabled={pending}
              />
              <Button size="sm" variant="outline" onClick={() => setHolidayOpen(true)}>
                <CalendarOff className="size-4" aria-hidden />
                Declare a holiday
              </Button>
              <Button size="sm" onClick={save} disabled={!dirty || pending}>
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

      {shown.length === 0 ? (
        <EmptyState
          icon={Search}
          title="Nobody matches"
          description="No staff member matches the search or the filter."
        />
      ) : quick ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-fill-4 2xl:grid-cols-5">
          {shown.map((row) => (
            <PersonChip
              key={row.staffId}
              name={row.name}
              meta={metaFor(row)}
              photoUrl={row.photoUrl}
              tone={row.mark as MarkTone}
              statusLabel={statusLabel(row)}
              badge={
                <span className="ml-auto flex shrink-0 items-center gap-1">
                  {row.punches > 0 && (
                    <Fingerprint className="size-3.5" aria-label="Recorded by a platform" />
                  )}
                  {row.leave && (
                    <span
                      className="rounded bg-background/60 px-1 text-[0.6rem] font-semibold"
                      title={`${row.leave.leaveType} — ${row.leave.status}`}
                    >
                      {row.leave.status === 'approved' ? 'LV' : 'LV?'}
                    </span>
                  )}
                  {row.remark && <MessageSquarePlus className="size-3.5" aria-label="Has a remark" />}
                </span>
              }
              /*
                A punched day is not a tile you can argue with. The correction
                for a wrong punch is another punch, on the day view, where the
                whole trail is visible — not a status typed over the top of it.
              */
              disabled={!canEdit || row.punches > 0}
              onClick={() => canEdit && row.punches === 0 && cycle(row)}
            />
          ))}
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y">
              {shown.map((row) => (
                <li key={row.staffId} className="px-4 py-3">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-3">
                      <PersonAvatar name={row.name} photoUrl={row.photoUrl} />
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 truncate font-medium">
                          {row.name}
                          {row.punches > 0 && (
                            <Fingerprint
                              className="size-3.5 shrink-0 text-info"
                              aria-label="Recorded by a platform"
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
                                ? `Leave approved · ${row.leave.leaveType}`
                                : `Leave applied · ${row.leave.leaveType}`}
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {row.punches > 0
                            ? `${time(row.firstIn)} → ${time(row.lastOut)} · on site ${formatSpan(row.spanMinutes)}`
                            : (metaFor(row) ??
                              (row.devicePin
                                ? `PIN ${row.devicePin}`
                                : 'Not enrolled on a platform'))}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => setRemarkFor(remarkFor === row.staffId ? null : row.staffId)}
                          title="Add a remark for this person on this day"
                          aria-expanded={remarkFor === row.staffId}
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

                      {row.punches > 0 ? (
                        <span
                          className={cn(
                            'rounded-md border px-2.5 py-1 text-xs font-medium',
                            MARK_TONE.present.chip,
                          )}
                          title="Recorded by a platform. Correct it with a punch on the day view, not by typing over it."
                        >
                          Present · punched
                        </span>
                      ) : (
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
                                  ? row.statusTypeId === option.typeId
                                  : !row.statusTypeId && row.mark === option.status
                              }
                              disabled={!canEdit}
                              onSelect={() => setMark(row.staffId, markOf(option))}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {(remarkFor === row.staffId || row.remark) && (
                    <div className="mt-2.5 sm:pl-12">
                      {remarkFor === row.staffId ? (
                        <Input
                          autoFocus
                          value={row.remark ?? ''}
                          maxLength={200}
                          placeholder="Why — “at the board meeting all morning”"
                          onChange={(event) =>
                            setRemarks((current) => ({
                              ...current,
                              [row.staffId]: event.target.value,
                            }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === 'Escape') setRemarkFor(null);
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
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {/* Same picker as the children's register, reading the staffroom's month. */}
          <DayPicker
            date={date}
            onChange={onDateChange}
            today={today}
            queryKey="staff"
            loadMonth={async (month) => {
              const result = await loadStaffMarkedDays(month);
              return result.ok ? result.data : null;
            }}
          />

          <div className="space-y-2">
            <Label htmlFor="staff-search">Find a colleague</Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="staff-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Name, employee no or department"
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
                { value: true, label: 'Quick', icon: LayoutGrid, hint: 'Tap only who is away' },
                { value: false, label: 'Detailed', icon: Rows3, hint: 'Statuses, punches, remarks' },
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
            emptyHint="No staff leave covers this day. Your role may also not include the leave module, in which case marking still works exactly as it does now."
            href="/staff/leave/approvals"
          />
        }
      >
        {quick && canEdit && rows.length > 0 && (
          <p className="rounded-lg border border-dashed border-border bg-surface/60 px-3.5 py-2.5 text-xs text-muted-foreground">
            Everyone unaccounted for starts <strong className="text-foreground">present</strong> —
            tap only those who are away, then save. Days a terminal recorded are left alone, and{' '}
            <Link href="/attendance/staff" className="text-primary-strong hover:underline">
              the day view
            </Link>{' '}
            still holds the punches, the spans and the month.
          </p>
        )}
        {roll}
      </MarkLayout>

      <ConfirmDialog
        open={holidayOpen}
        onOpenChange={setHolidayOpen}
        title="Declare this day a holiday?"
        description={
          <>
            Every active staff member is marked holiday for{' '}
            <span className="font-medium">{date}</span>. Anybody the biometric platform has already
            recorded keeps their punches and stays present. If someone came in and worked on the
            holiday, their record is not removed.
          </>
        }
        confirmLabel="Declare holiday"
        onConfirm={async () => {
          const result = await markStaffHoliday(date);
          const data = toastResult(
            result,
            result.ok
              ? result.data.marked > 0
                ? `${result.data.marked} marked holiday`
                : 'Everyone already has a record for this day'
              : undefined,
          );
          if (data) await query.refetch();
          setHolidayOpen(false);
        }}
      />
    </div>
  );
}
