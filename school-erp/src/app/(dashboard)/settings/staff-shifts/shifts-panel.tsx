'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Clock, Pencil, Plus, Power, Star } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { SwitchField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { saveShift, setShiftActive } from '@/features/attendance/shift-actions';
import { shiftSchema, type ShiftInput } from '@/features/attendance/shift-schema';
import { clockLabel, minutesLabel, spanBetween, WEEKDAYS } from '@/features/attendance/shift-format';
import type { ShiftSummary } from '@/features/attendance/shifts';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The shifts a school runs.
 *
 * Read as cards rather than a table because a shift is six numbers that only
 * make sense beside each other — a 15-minute grace means nothing without the
 * 09:00 it is grace on — and a row of six numeric columns is a spreadsheet
 * somebody has to decode. The card states the duty as a sentence and keeps the
 * thresholds as chips underneath.
 */

const BLANK: ShiftInput = {
  name: '',
  starts_at: '09:00',
  ends_at: '16:00',
  grace_in_minutes: 15,
  grace_out_minutes: 10,
  break_minutes: 0,
  min_full_day_minutes: '',
  min_half_day_minutes: '',
  half_day_after_late_minutes: '',
  weekly_offs: [0],
  is_active: true,
  is_default: false,
};

function toForm(shift: ShiftSummary): ShiftInput {
  return {
    id: shift.id,
    name: shift.name,
    // Postgres hands back `09:00:00`; a time input refuses anything but HH:MM.
    starts_at: shift.starts_at.slice(0, 5),
    ends_at: shift.ends_at.slice(0, 5),
    grace_in_minutes: shift.grace_in_minutes,
    grace_out_minutes: shift.grace_out_minutes,
    break_minutes: shift.break_minutes,
    min_full_day_minutes: shift.min_full_day_minutes ?? '',
    min_half_day_minutes: shift.min_half_day_minutes ?? '',
    half_day_after_late_minutes: shift.half_day_after_late_minutes ?? '',
    weekly_offs: shift.weekly_offs ?? [],
    is_active: shift.is_active,
    is_default: shift.is_default,
  };
}

export function ShiftsPanel({ shifts, canEdit }: { shifts: ShiftSummary[]; canEdit: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<ShiftInput | null>(null);
  const [pending, start] = useTransition();

  function toggle(shift: ShiftSummary) {
    start(async () => {
      toastResult(
        await setShiftActive(shift.id, !shift.is_active),
        shift.is_active
          ? `${shift.name} retired. The days already judged against it keep their figures.`
          : `${shift.name} is available again.`,
      );
      router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {shifts.length === 0
            ? 'No shifts yet. Until one exists, a punch says only that somebody was seen.'
            : `${shifts.length} shift${shifts.length === 1 ? '' : 's'}`}
        </p>
        {canEdit && shifts.length > 0 && (
          <Button onClick={() => setEditing(BLANK)}>
            <Plus className="size-4" aria-hidden />
            New shift
          </Button>
        )}
      </div>

      {shifts.length === 0 ? (
        <EmptyState
          icon={Clock}
          title="No shifts set up"
          description="A biometric device records the time a person arrived. Without a shift, there is no start time to compare that against, so everyone who punches is simply marked present. A punch at 08:50 and a punch at 11:40 are treated the same way."
          action={
            canEdit ? (
              <Button onClick={() => setEditing(BLANK)}>
                <Plus className="size-4" aria-hidden />
                Create the first shift
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
          {shifts.map((shift) => (
            <ShiftCard
              key={shift.id}
              shift={shift}
              canEdit={canEdit}
              pending={pending}
              onEdit={() => setEditing(toForm(shift))}
              onToggle={() => toggle(shift)}
            />
          ))}
        </div>
      )}

      <ShiftDialog
        values={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          router.refresh();
        }}
      />
    </div>
  );
}

function ShiftCard({
  shift,
  canEdit,
  pending,
  onEdit,
  onToggle,
}: {
  shift: ShiftSummary;
  canEdit: boolean;
  pending: boolean;
  onEdit: () => void;
  onToggle: () => void;
}) {
  const offs = (shift.weekly_offs ?? [])
    .map((day) => WEEKDAYS.find((entry) => entry.value === day)?.short)
    .filter(Boolean);

  const paid = Math.max(0, spanBetween(shift.starts_at, shift.ends_at) - shift.break_minutes);

  return (
    <Card className={cn('overflow-hidden', !shift.is_active && 'opacity-60')}>
      {/* The crown: the duty itself, which is what the card is about. */}
      <div className="bg-primary-subtle/40 border-b px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="truncate font-semibold">{shift.name}</p>
              {shift.is_default && (
                <Badge variant="secondary" className="gap-1">
                  <Star className="size-3" aria-hidden />
                  Default
                </Badge>
              )}
              {!shift.is_active && <Badge variant="outline">Retired</Badge>}
            </div>
            <p className="mt-1 text-sm tabular-nums text-muted-foreground">
              {clockLabel(shift.starts_at)} – {clockLabel(shift.ends_at)}
              {' · '}
              {minutesLabel(paid)} on duty
            </p>
          </div>
        </div>
      </div>

      <CardContent className="space-y-3 px-5 py-4 text-sm">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
          <Fact label="Grace in" value={`${shift.grace_in_minutes} min`} />
          <Fact label="Grace out" value={`${shift.grace_out_minutes} min`} />
          <Fact
            label="Break"
            value={shift.break_minutes > 0 ? `${shift.break_minutes} min` : 'None'}
          />
          <Fact label="Weekly off" value={offs.length > 0 ? offs.join(', ') : 'None'} />
        </dl>

        {/*
          The thresholds, stated only when they exist. Null means the school
          asked for no opinion about hours, and printing "—" three times would
          make an unconfigured shift look broken rather than deliberately quiet.
        */}
        {(shift.min_full_day_minutes !== null ||
          shift.min_half_day_minutes !== null ||
          shift.half_day_after_late_minutes !== null) && (
          <div className="flex flex-wrap gap-1.5 border-t pt-3">
            {shift.min_full_day_minutes !== null && (
              <Chip>Full day needs {minutesLabel(shift.min_full_day_minutes)}</Chip>
            )}
            {shift.min_half_day_minutes !== null && (
              <Chip>Under {minutesLabel(shift.min_half_day_minutes)} is no day</Chip>
            )}
            {shift.half_day_after_late_minutes !== null && (
              <Chip>Half day if over {shift.half_day_after_late_minutes} min late</Chip>
            )}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <span className="text-xs text-muted-foreground">
            {shift.assignedStaff === 0
              ? 'Nobody on it'
              : `${shift.assignedStaff} ${shift.assignedStaff === 1 ? 'person' : 'people'}`}
          </span>
          {canEdit && (
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={onEdit}>
                <Pencil className="size-4" aria-hidden />
                Edit
              </Button>
              <Button size="sm" variant="ghost" disabled={pending} onClick={onToggle}>
                <Power className="size-4" aria-hidden />
                {shift.is_active ? 'Retire' : 'Restore'}
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
      {children}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* The editor                                                                 */
/* -------------------------------------------------------------------------- */

function ShiftDialog({
  values,
  onClose,
  onSaved,
}: {
  values: ShiftInput | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open={values !== null} onOpenChange={(open) => !open && onClose()}>
      {/*
        `sm:max-w-2xl`, not `max-w-2xl`: the dialog primitive sets `sm:max-w-lg`
        of its own, and a bare utility loses the cascade to it and silently
        renders at 512px.
      */}
      <DialogContent className="sm:max-w-2xl">
        {values && <ShiftForm key={values.id ?? 'new'} values={values} onSaved={onSaved} />}
      </DialogContent>
    </Dialog>
  );
}

function ShiftForm({ values, onSaved }: { values: ShiftInput; onSaved: () => void }) {
  const form = useForm<ShiftInput>({
    resolver: zodResolver(shiftSchema),
    defaultValues: values,
  });

  const startsAt = useWatch({ control: form.control, name: 'starts_at' });
  const endsAt = useWatch({ control: form.control, name: 'ends_at' });
  const breakMinutes = useWatch({ control: form.control, name: 'break_minutes' });
  const offs = useWatch({ control: form.control, name: 'weekly_offs' }) ?? [];

  const onDuty =
    typeof startsAt === 'string' && typeof endsAt === 'string' && endsAt > startsAt
      ? Math.max(0, spanBetween(startsAt, endsAt) - (Number(breakMinutes) || 0))
      : null;

  async function submit(input: ShiftInput) {
    const saved = handleActionResult(form, await saveShift(input), {
      successMessage: values.id ? 'Shift updated.' : 'Shift created.',
    });
    if (saved) onSaved();
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(submit)}>
        <DialogHeader>
          <DialogTitle>{values.id ? 'Edit shift' : 'New shift'}</DialogTitle>
          <DialogDescription>
            When this duty runs, and what counts as having served it. Leave the three thresholds
            empty and the shift marks lateness only — which is the right setting for a terminal
            that takes a single daily punch and has no hours to offer.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[65vh] space-y-5 overflow-y-auto py-4">
          <TextField
            control={form.control}
            name="name"
            label="Name"
            required
            placeholder="General duty"
            description="What your staff call it, such as General Duty, Half Day or Office Hours."
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField control={form.control} name="starts_at" label="Starts at" type="time" required />
            <TextField control={form.control} name="ends_at" label="Ends at" type="time" required />
          </div>

          {onDuty !== null && (
            <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
              {minutesLabel(onDuty)} on duty after the break.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <TextField
              control={form.control}
              name="grace_in_minutes"
              label="Grace in (min)"
              type="number"
              min={0}
              max={240}
              description="No one is marked late within this period."
            />
            <TextField
              control={form.control}
              name="grace_out_minutes"
              label="Grace out (min)"
              type="number"
              min={0}
              max={240}
              description="Leaving inside this is not early."
            />
            <TextField
              control={form.control}
              name="break_minutes"
              label="Break (min)"
              type="number"
              min={0}
              max={480}
              description="Taken off the worked total."
            />
          </div>

          <WeeklyOffPicker
            value={offs as number[]}
            onChange={(next) => form.setValue('weekly_offs', next, { shouldDirty: true })}
          />

          <div className="space-y-3 rounded-lg border p-4">
            <div>
              <p className="text-sm font-medium">How short is too short</p>
              <p className="text-xs text-muted-foreground">
                All three are optional, and empty means form no opinion. A day is a full day until
                one of these says otherwise — never the other way round.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <TextField
                control={form.control}
                name="min_full_day_minutes"
                label="Full day needs (min)"
                type="number"
                min={0}
                max={1440}
                placeholder="—"
              />
              <TextField
                control={form.control}
                name="min_half_day_minutes"
                label="Below this, no day (min)"
                type="number"
                min={0}
                max={1440}
                placeholder="—"
              />
              <TextField
                control={form.control}
                name="half_day_after_late_minutes"
                label="Half day if late by (min)"
                type="number"
                min={0}
                max={1440}
                placeholder="—"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <SwitchField
              control={form.control}
              name="is_active"
              label="Available"
              description="Retired shifts keep their history but cannot be assigned."
            />
            <SwitchField
              control={form.control}
              name="is_default"
              label="Default shift"
              description="The one this school runs on. Only one may hold it."
            />
          </div>
        </div>

        <DialogFooter>
          <Button type="submit" disabled={form.formState.isSubmitting}>
            {values.id ? 'Save changes' : 'Create shift'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}

/**
 * Seven toggles rather than seven checkboxes.
 *
 * A Radix checkbox inside a `<label>` re-enters its own click handler and locks
 * the page — a known trap in this codebase — and a weekly off is a pressed
 * state rather than a consent box anyway.
 */
function WeeklyOffPicker({
  value,
  onChange,
}: {
  value: number[];
  onChange: (next: number[]) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Weekly off</p>
      <div className="flex flex-wrap gap-2">
        {WEEKDAYS.map((day) => {
          const on = value.includes(day.value);
          return (
            <button
              key={day.value}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange(
                  on ? value.filter((entry) => entry !== day.value) : [...value, day.value].sort(),
                )
              }
              className={cn(
                'rounded-full border px-3 py-1.5 text-sm transition-colors',
                on
                  ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
                  : 'text-muted-foreground hover:bg-muted',
              )}
            >
              {day.short}
            </button>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        The school is open, this person is not due. A punch on a weekly off stays on the record; it
        just is not measured against a shift nobody was working.
      </p>
    </div>
  );
}
