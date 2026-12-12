'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { CalendarOff, Fingerprint, MoreHorizontal, PlusCircle, Undo2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { StatCard } from '@/components/shared/stat-card';
import {
  clearStaffDay,
  markStaffDay,
  markStaffHoliday,
} from '@/features/attendance/staff-actions';
import { ManualPunchDialog } from '@/features/attendance/manual-punch-dialog';

import { PunchTimelineDialog } from './punch-timeline';
import { formatSpan, NO_RECORD, type StaffMark } from '@/features/attendance/staff-marks';
// Types only — erased before the bundle exists, so the `server-only` loader
// they come from never reaches the browser.
import type { StaffDay, StaffDayRow } from '@/features/attendance/staff-register';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Staff attendance for one day.
 *
 * ── Why "no record" is its own state and not an absence ────────────────────
 * The student register defaults an unmarked child to present, because a teacher
 * fills it in from a room they can see. Nobody sits and marks staff attendance
 * — the hardware does — so silence here means the terminal did not see them,
 * which is not the same as their not being at work. It could equally be a
 * device that spent the morning unplugged.
 *
 * Rendering that as an absence is how a payroll deduction gets made for a day
 * somebody worked, so it is rendered as what it is: nothing was recorded, and
 * somebody has to say what happened.
 *
 * ── Why there is no "mark present" button ──────────────────────────────────
 * Present is what having a punch MEANS. An office that can type it for a day
 * with no punch has an attendance system that proves nothing. Somebody who was
 * genuinely at work on a day the terminal missed gets a manual punch instead,
 * with a note and an author — a claim, not a status.
 */

const MARK_STYLE: Record<StaffMark, { label: string; className: string }> = {
  present: { label: 'Present', className: 'bg-success-subtle text-success-strong ring-success/25' },
  absent: { label: 'Absent', className: 'bg-destructive-subtle text-destructive ring-destructive/25' },
  leave: { label: 'Leave', className: 'bg-info-subtle text-info-strong ring-info/25' },
  holiday: { label: 'Holiday', className: 'bg-muted text-muted-foreground ring-border' },
  [NO_RECORD]: { label: 'No record', className: 'bg-warning-subtle text-warning-foreground ring-warning/40' },
};

function time(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

export function StaffDayView({
  day,
  canEdit,
  today,
}: {
  day: StaffDay;
  canEdit: boolean;
  /**
   * Today, on the school's clock, read by the loader that renders this.
   *
   * A prop rather than a clock read here, for the two reasons `schoolToday`
   * gives: a component that reads the clock during its own render is impure,
   * and a UTC date is yesterday until half past five in the morning — which
   * put the ceiling on this picker a day short and left somebody opening the
   * register first thing unable to select the day they were standing in.
   */
  today: string;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [punchFor, setPunchFor] = useState<StaffDayRow | null>(null);
  const [manualFor, setManualFor] = useState<StaffDayRow | null>(null);
  const [holidayOpen, setHolidayOpen] = useState(false);

  function goToDate(date: string) {
    router.push(`/attendance/staff?date=${date}`);
  }

  function mark(row: StaffDayRow, status: 'absent' | 'leave' | 'holiday') {
    startTransition(async () => {
      const result = await markStaffDay({ staff_id: row.staffId, date: day.date, status });
      if (toastResult(result, `${row.name} marked ${status}`)) router.refresh();
    });
  }

  const columns = useMemo<ColumnDef<StaffDayRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Name',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium text-foreground">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[row.original.employeeNo, row.original.department].filter(Boolean).join(' · ') || '—'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'devicePin',
        header: 'PIN',
        cell: ({ row }) =>
          row.original.devicePin ? (
            <span className="font-mono text-xs tabular-nums">{row.original.devicePin}</span>
          ) : (
            <span className="text-xs text-muted-foreground" title="No platform can record this person">
              not enrolled
            </span>
          ),
      },
      {
        accessorKey: 'firstIn',
        header: 'First in',
        cell: ({ row }) => <span className="tabular-nums">{time(row.original.firstIn)}</span>,
      },
      {
        accessorKey: 'lastOut',
        header: 'Last out',
        cell: ({ row }) => <span className="tabular-nums">{time(row.original.lastOut)}</span>,
      },
      {
        /*
          Due, and how far off it — 0382.
          Between the arrival and the span on purpose: "in at 09:40" means
          nothing until the column beside it says nine o'clock was the deal.
          A person with no shift gets an em dash rather than "on time", which
          would be an opinion this row has no basis for.
        */
        id: 'due',
        header: 'Due / late',
        cell: ({ row }) => {
          const { shiftName, expectedIn, lateMinutes, isWeeklyOff } = row.original;

          if (isWeeklyOff) {
            return (
              <span className="text-xs text-muted-foreground" title={shiftName ?? undefined}>
                weekly off
              </span>
            );
          }
          if (!shiftName) {
            return (
              <span
                className="text-xs text-muted-foreground"
                title="No shift is set for this person, so there is no start time to compare against. Set one under Settings → Staff Shifts."
              >
                no shift
              </span>
            );
          }

          return (
            <div className="min-w-0">
              <p className="tabular-nums">{time(expectedIn)}</p>
              {lateMinutes === null ? (
                <p className="text-xs text-muted-foreground">{shiftName}</p>
              ) : lateMinutes > 0 ? (
                <p className="text-xs font-medium text-warning-strong">
                  {lateMinutes} min late
                </p>
              ) : (
                <p className="text-xs text-success-strong">on time</p>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'spanMinutes',
        header: 'On site',
        cell: ({ row }) => (
          <span
            className="tabular-nums text-muted-foreground"
            title="From the first punch to the last punch. This includes breaks, so it is not a payable figure."
          >
            {formatSpan(row.original.spanMinutes)}
          </span>
        ),
      },
      {
        accessorKey: 'mark',
        header: 'Status',
        cell: ({ row }) => {
          const style = MARK_STYLE[row.original.mark];
          return (
            <div className="flex items-center gap-1.5">
              <span
                className={cn(
                  'inline-flex w-fit items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                  style.className,
                )}
              >
                {style.label}
              </span>
              {row.original.punches > 0 && (
                <span className="text-xs text-muted-foreground" title="Punches recorded">
                  ×{row.original.punches}
                </span>
              )}
              {/*
                Half a day, said out loud — 0382.
                Only when the shift's own thresholds produced it. A full day is
                the unremarkable case and does not need a badge, and a null
                day_value means the question did not apply, which is not
                something to announce on every holiday row.
              */}
              {row.original.dayValue !== null && row.original.dayValue < 1 && (
                <span
                  className="rounded bg-warning-subtle px-1.5 py-0.5 text-[0.65rem] font-medium text-warning-foreground"
                  title={
                    row.original.workedMinutes === null
                      ? 'Short of the shift’s threshold'
                      : `${formatSpan(row.original.workedMinutes)} worked, after the shift’s break`
                  }
                >
                  {row.original.dayValue === 0.5 ? 'Half day' : 'No day'}
                </span>
              )}
              {/*
                What the leave module already says about this date, printed
                beside the status it explains. "No record" on a day somebody
                applied for and was granted leave is not a mystery — it is an
                answer that was sitting one module away, and the office should
                not have to go and look for it.
              */}
              {row.original.leave && (
                <span
                  className={cn(
                    'rounded px-1.5 py-0.5 text-[0.65rem] font-medium',
                    row.original.leave.status === 'approved'
                      ? 'bg-info-subtle text-info-strong'
                      : 'bg-warning-subtle text-warning-foreground',
                  )}
                  title={
                    [row.original.leave.leaveType, row.original.leave.reason]
                      .filter(Boolean)
                      .join(' — ') || undefined
                  }
                >
                  {row.original.leave.status === 'approved' ? 'Leave approved' : 'Leave applied'}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        cell: ({ row }) => (
          <div className="flex justify-end">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-7">
                  <MoreHorizontal className="size-4" />
                  <span className="sr-only">Day actions</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem onSelect={() => setPunchFor(row.original)}>
                  <Fingerprint className="size-4" /> See the punches
                </DropdownMenuItem>

                {canEdit && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                      What the office states
                    </DropdownMenuLabel>
                    <DropdownMenuItem onSelect={() => mark(row.original, 'absent')}>
                      Mark absent
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => mark(row.original, 'leave')}>
                      Mark on leave
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => mark(row.original, 'holiday')}>
                      Mark holiday
                    </DropdownMenuItem>

                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setManualFor(row.original)}>
                      <PlusCircle className="size-4" /> Record a punch by hand
                    </DropdownMenuItem>

                    {row.original.mark !== NO_RECORD && row.original.punches === 0 && (
                      <DropdownMenuItem
                        onSelect={() =>
                          startTransition(async () => {
                            const result = await clearStaffDay(row.original.staffId, day.date);
                            if (toastResult(result, 'Cleared')) router.refresh();
                          })
                        }
                      >
                        <Undo2 className="size-4" /> Clear this statement
                      </DropdownMenuItem>
                    )}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canEdit, day.date],
  );

  const noRecord = day.totals[NO_RECORD];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="staff-attendance-date">Date</Label>
          <Input
            id="staff-attendance-date"
            type="date"
            value={day.date}
            max={today}
            onChange={(event) => event.target.value && goToDate(event.target.value)}
            className="w-44"
          />
        </div>

        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => setHolidayOpen(true)}>
            <CalendarOff className="size-4" /> Declare a holiday
          </Button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Present" value={day.totals.present} tone="success" index={0} />
        {/*
          Late is beside the marks, never among them — 0382. These people are
          present; folding them in would stop the row adding up to the
          staffroom. The hint is what makes a nought honest: with no roster
          nobody CAN be late, and a green zero would read as punctuality.
        */}
        <StatCard
          label="Late in"
          value={day.late}
          tone={day.late > 0 ? 'warning' : 'neutral'}
          hint={
            day.unrostered > 0
              ? `${day.unrostered} with no shift to judge against`
              : undefined
          }
          index={1}
        />
        <StatCard label="Absent" value={day.totals.absent} tone="destructive" index={2} />
        <StatCard label="On leave" value={day.totals.leave} tone="info" index={3} />
        <StatCard
          label="No record"
          value={noRecord}
          tone={noRecord > 0 ? 'warning' : 'neutral'}
          hint={noRecord > 0 ? 'Nobody has said what happened' : undefined}
          index={4}
        />
      </div>

      <DataTable
        columns={columns}
        data={day.rows}
        searchPlaceholder="Search staff"
        emptyTitle="No active staff"
        emptyDescription="Add staff before attendance can be recorded for them."
        hideColumnToggle
        pageSize={50}
      />

      {/* ---------------------------------------------------------------- */}
      {/* The punches behind a day                                          */}
      {/* ---------------------------------------------------------------- */}
      <PunchTimelineDialog
        person={punchFor}
        date={day.date}
        canEdit={canEdit}
        onOpenChange={(open) => !open && setPunchFor(null)}
        /*
          One manual-punch dialog on the screen, not two. Correcting a day is
          the commonest thing somebody does *after* reading its punches, so the
          timeline offers it — but it hands the row back here rather than
          opening a second copy of the form that would then need its own reset.
        */
        onRecordByHand={(person) => {
          setPunchFor(null);
          setManualFor(person);
        }}
      />

      {/* The same dialog the student register uses — see its own header. */}
      <ManualPunchDialog
        subject="staff"
        person={manualFor ? { id: manualFor.staffId, name: manualFor.name } : null}
        date={day.date}
        onOpenChange={(open) => !open && setManualFor(null)}
        onSaved={() => router.refresh()}
      />

      <ConfirmDialog
        open={holidayOpen}
        onOpenChange={setHolidayOpen}
        title="Declare this day a holiday?"
        description={
          <>
            Every active staff member is marked holiday for{' '}
            <span className="font-medium">{day.date}</span>. Anybody the biometric platform has
            already recorded keeps their punches and stays present. If someone came in and worked
            on the holiday, their record is not removed.
          </>
        }
        confirmLabel="Declare holiday"
        onConfirm={async () => {
          const result = await markStaffHoliday(day.date);
          const data = toastResult(
            result,
            result.ok
              ? result.data.marked > 0
                ? `${result.data.marked} marked holiday`
                : 'Everyone already has a record for this day'
              : undefined,
          );
          if (data) router.refresh();
          setHolidayOpen(false);
        }}
      />
    </div>
  );
}
