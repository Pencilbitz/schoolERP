'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { CalendarX, Search, UserCog } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { assignShift, endAssignment } from '@/features/attendance/shift-actions';
import {
  shiftAssignmentFormSchema,
  type ShiftAssignmentFormInput,
} from '@/features/attendance/shift-schema';
import { clockLabel, WEEKDAYS, weekdayLabel } from '@/features/attendance/shift-format';
import type { Roster, RosterRow } from '@/features/attendance/shifts';
import type { ShiftSummary } from '@/features/attendance/shifts';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { schoolToday } from '@/lib/school-time';
import { cn } from '@/lib/utils';

/**
 * Who works when.
 *
 * The screen exists for one number — how many people have no shift at all —
 * because until somebody is on a shift their punches are still just sightings.
 * So the unassigned are counted at the top, filterable to on their own, and
 * assignable in one go rather than one at a time.
 */
export function RosterPanel({
  roster,
  shifts,
  canEdit,
}: {
  roster: Roster;
  shifts: ShiftSummary[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState<string>('');
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [assigning, setAssigning] = useState(false);
  const [ending, setEnding] = useState<{ id: string; name: string; shift: string } | null>(null);
  const [, start] = useTransition();

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return roster.rows.filter((row) => {
      if (onlyUnassigned && row.assignments.length > 0) return false;
      if (department && row.department !== department) return false;
      if (!needle) return true;
      return (
        row.name.toLowerCase().includes(needle) ||
        (row.employeeNo ?? '').toLowerCase().includes(needle)
      );
    });
  }, [roster.rows, query, department, onlyUnassigned]);

  const active = shifts.filter((shift) => shift.is_active);
  const allPicked = rows.length > 0 && rows.every((row) => picked.has(row.staffId));

  function toggleAll() {
    setPicked(allPicked ? new Set() : new Set(rows.map((row) => row.staffId)));
  }

  function toggleOne(staffId: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(staffId)) next.delete(staffId);
      else next.add(staffId);
      return next;
    });
  }

  if (active.length === 0) {
    return (
      <EmptyState
        icon={UserCog}
        title="No shift to put anyone on"
        description="Create a shift before you assign it to staff."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[14rem] flex-1">
          <Search
            className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by name or employee number"
            className="pl-8"
          />
        </div>

        <select
          value={department}
          onChange={(event) => setDepartment(event.target.value)}
          className="h-9 rounded-md border bg-background px-3 text-sm"
        >
          <option value="">All departments</option>
          {roster.departments.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>

        <Button
          variant={onlyUnassigned ? 'default' : 'outline'}
          onClick={() => setOnlyUnassigned((value) => !value)}
        >
          No shift
          {roster.unassigned > 0 && (
            <Badge variant="secondary" className="ml-1">
              {roster.unassigned}
            </Badge>
          )}
        </Button>

        {canEdit && (
          <Button disabled={picked.size === 0} onClick={() => setAssigning(true)}>
            Assign shift
            {picked.size > 0 && <Badge variant="secondary" className="ml-1">{picked.size}</Badge>}
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              {canEdit && (
                <th className="w-10 px-3 py-2">
                  <Checkbox
                    checked={allPicked}
                    onCheckedChange={toggleAll}
                    aria-label="Select everyone shown"
                  />
                </th>
              )}
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Department</th>
              <th className="px-3 py-2 font-medium">Shift</th>
              {canEdit && <th className="w-10 px-3 py-2" />}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={canEdit ? 5 : 3} className="px-3 py-8 text-center text-muted-foreground">
                  Nobody matches that.
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <RosterLine
                key={row.staffId}
                row={row}
                canEdit={canEdit}
                picked={picked.has(row.staffId)}
                onPick={() => toggleOne(row.staffId)}
                onEnd={(assignment) =>
                  setEnding({ id: assignment.id, name: row.name, shift: assignment.shiftName })
                }
              />
            ))}
          </tbody>
        </table>
      </div>

      <AssignDialog
        open={assigning}
        count={picked.size}
        staffIds={[...picked]}
        shifts={active}
        onClose={() => setAssigning(false)}
        onSaved={() => {
          setAssigning(false);
          setPicked(new Set());
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => !open && setEnding(null)}
        title="End this assignment?"
        description={
          ending
            ? `${ending.name} stops being on ${ending.shift} from tomorrow. The days already recorded keep the shift they were judged against.`
            : ''
        }
        confirmLabel="End it"
        onConfirm={() => {
          const target = ending;
          if (!target) return;
          start(async () => {
            toastResult(
              await endAssignment({ id: target.id, effective_to: schoolToday() }),
              'Assignment ended.',
            );
            setEnding(null);
            router.refresh();
          });
        }}
      />
    </div>
  );
}

function RosterLine({
  row,
  canEdit,
  picked,
  onPick,
  onEnd,
}: {
  row: RosterRow;
  canEdit: boolean;
  picked: boolean;
  onPick: () => void;
  onEnd: (assignment: RosterRow['assignments'][number]) => void;
}) {
  return (
    <tr className={cn('border-t', picked && 'bg-primary-subtle/30')}>
      {canEdit && (
        <td className="px-3 py-2">
          <Checkbox checked={picked} onCheckedChange={onPick} aria-label={`Select ${row.name}`} />
        </td>
      )}
      <td className="px-3 py-2">
        <span className="font-medium">{row.name}</span>
        {row.employeeNo && (
          <span className="ml-2 text-xs text-muted-foreground">{row.employeeNo}</span>
        )}
      </td>
      <td className="px-3 py-2 text-muted-foreground">{row.department ?? '—'}</td>
      <td className="px-3 py-2">
        {row.assignments.length === 0 ? (
          <span className="inline-flex items-center gap-1 text-warning-strong">
            <CalendarX className="size-3.5" aria-hidden />
            No shift
          </span>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {row.assignments.map((assignment) => (
              <span
                key={assignment.id}
                className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs"
              >
                <span className="font-medium">{assignment.shiftName}</span>
                <span className="text-muted-foreground tabular-nums">
                  {clockLabel(assignment.startsAt)}–{clockLabel(assignment.endsAt)}
                </span>
                {assignment.weekday !== null && (
                  <span className="text-muted-foreground">
                    · {weekdayLabel(assignment.weekday)}s only
                  </span>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => onEnd(assignment)}
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={`End ${assignment.shiftName} for ${row.name}`}
                  >
                    ×
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
      </td>
      {canEdit && <td />}
    </tr>
  );
}

/* -------------------------------------------------------------------------- */
/* Assigning                                                                  */
/* -------------------------------------------------------------------------- */

function AssignDialog({
  open,
  count,
  staffIds,
  shifts,
  onClose,
  onSaved,
}: {
  open: boolean;
  count: number;
  staffIds: string[];
  shifts: ShiftSummary[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const form = useForm<ShiftAssignmentFormInput>({
    resolver: zodResolver(shiftAssignmentFormSchema),
    defaultValues: {
      shift_id: shifts.find((shift) => shift.is_default)?.id ?? shifts[0]?.id ?? '',
      weekday: '',
      effective_from: schoolToday(),
      note: '',
    },
  });

  /*
    `staffIds` is read here, at submit time, and never put in `defaultValues`.
    This dialog stays mounted for the life of the screen, so its defaults were
    captured when nothing was ticked — see the note on `shiftAssignmentFormSchema`.
  */
  async function submit(input: ShiftAssignmentFormInput) {
    const saved = handleActionResult(form, await assignShift({ ...input, staff_ids: staffIds }), {
      successMessage: 'Shift assigned.',
    });
    if (saved) onSaved();
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)}>
            <DialogHeader>
              <DialogTitle>
                Assign a shift to {count} {count === 1 ? 'person' : 'people'}
              </DialogTitle>
              <DialogDescription>
                Whatever shift they are on now ends the day before this starts. So the months
                already recorded keep the shift they were actually judged
                against.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-4">
              <SelectField
                control={form.control}
                name="shift_id"
                label="Shift"
                required
                options={shifts.map((shift) => ({
                  value: shift.id,
                  label: `${shift.name} · ${clockLabel(shift.starts_at)}–${clockLabel(shift.ends_at)}`,
                }))}
              />

              <SelectField
                control={form.control}
                name="weekday"
                label="Applies on"
                allowClear
                clearLabel="Every day"
                description="Choose one weekday to set a shorter day, such as a shorter Saturday. It overrides the normal shift on that day only and leaves the rest of the week unchanged."
                options={WEEKDAYS.map((day) => ({
                  value: String(day.value),
                  label: `${day.label}s only`,
                }))}
              />

              <TextField
                control={form.control}
                name="effective_from"
                label="Effective from"
                type="date"
                required
                description="Days from this date onwards are recomputed against the new shift."
              />

              <TextField
                control={form.control}
                name="note"
                label="Note"
                placeholder="Reason for the schedule change (optional)"
              />
            </div>

            <DialogFooter>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                Assign
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
