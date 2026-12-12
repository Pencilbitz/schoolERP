'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { ArrowRight, CalendarDays, Coffee, Loader2 } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { RecordManager, type ManagedField } from '@/components/shared/record-manager';
import {
  createPeriod,
  deletePeriod,
  saveWorkingDays,
  updatePeriod,
} from '@/features/academic-setup/actions';
import { periodSchema, type PeriodInput } from '@/features/academic-setup/schema';
import { WEEKDAY_NAMES } from '@/features/academic-setup/constants';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import type { HolidayRow, PeriodRow, WorkingDayRow } from '@/types/database';

/** `09:30:00` → `09:30`, which is what a time input expects. */
const toInputTime = (value: string) => value.slice(0, 5);

export function CalendarWorkspace({
  periods,
  workingDays,
  holidays,
  canEdit,
}: {
  periods: PeriodRow[];
  workingDays: WorkingDayRow[];
  /** Only counted here. The rows themselves are edited on /academics/calendar. */
  holidays: HolidayRow[];
  canEdit: boolean;
}) {
  const teachingPeriods = periods.filter((p) => !p.is_break).length;

  const periodColumns = useMemo<ColumnDef<PeriodRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Period',
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            {row.original.is_break && (
              <Coffee className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            )}
            <span className="font-medium">{row.original.name}</span>
          </div>
        ),
      },
      {
        id: 'time',
        header: 'Time',
        cell: ({ row }) => (
          <span className="font-mono text-sm">
            {toInputTime(row.original.start_time)} – {toInputTime(row.original.end_time)}
          </span>
        ),
      },
      {
        id: 'duration',
        header: 'Duration',
        cell: ({ row }) => `${minutesBetween(row.original.start_time, row.original.end_time)} min`,
      },
      {
        accessorKey: 'is_break',
        header: 'Type',
        cell: ({ row }) => (
          <Badge variant={row.original.is_break ? 'outline' : 'secondary'}>
            {row.original.is_break ? 'Break' : 'Teaching'}
          </Badge>
        ),
      },
    ],
    [],
  );

  const periodFields = useMemo<ManagedField<PeriodInput>[]>(
    () => [
      { name: 'name', label: 'Period name', required: true, placeholder: 'Period 1' },
      { name: 'sort_order', label: 'Sort order', type: 'number', min: 0 },
      { name: 'start_time', label: 'Starts', type: 'text', placeholder: '09:00', required: true },
      { name: 'end_time', label: 'Ends', type: 'text', placeholder: '09:45', required: true },
      {
        name: 'is_break',
        label: 'This is a break',
        type: 'switch',
        description: 'Breaks hold a slot in the day but carry no subject.',
        wide: true,
      },
    ],
    [],
  );

  return (
    <Tabs defaultValue="periods" className="space-y-6">
      <TabsList className="flex-wrap">
        <TabsTrigger value="periods">Periods ({periods.length})</TabsTrigger>
        <TabsTrigger value="week">Working week</TabsTrigger>
        <TabsTrigger value="holidays">Calendar ({holidays.length})</TabsTrigger>
      </TabsList>

      <TabsContent value="periods" className="space-y-4">
        {periods.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {teachingPeriods} teaching {teachingPeriods === 1 ? 'period' : 'periods'} and{' '}
            {periods.length - teachingPeriods}{' '}
            {periods.length - teachingPeriods === 1 ? 'break' : 'breaks'} a day. Periods may not
            overlap in time — the database rejects it.
          </p>
        )}
        <RecordManager<PeriodRow, PeriodInput>
          records={periods}
          columns={periodColumns}
          fields={periodFields}
          schema={periodSchema}
          canEdit={canEdit}
          toDefaults={(record) => ({
            name: record?.name ?? '',
            start_time: record ? toInputTime(record.start_time) : '',
            end_time: record ? toInputTime(record.end_time) : '',
            is_break: record?.is_break ?? false,
            sort_order: record?.sort_order ?? periods.length,
          })}
          onCreate={createPeriod}
          onUpdate={updatePeriod}
          onDelete={deletePeriod}
          describeRecord={(record) => record.name}
          labels={{
            singular: 'period',
            plural: 'periods',
            emptyTitle: 'No periods defined',
            emptyDescription:
              'Set the daily bell schedule. The timetable grid has one column per period.',
            searchPlaceholder: 'Search periods…',
            dialogDescription: 'Use 24-hour times, e.g. 09:00 and 09:45.',
          }}
        />
      </TabsContent>

      <TabsContent value="week">
        <WorkingWeek days={workingDays} canEdit={canEdit} />
      </TabsContent>

      <TabsContent value="holidays">
        <CalendarPointer count={holidays.length} />
      </TabsContent>

    </Tabs>
  );
}

/**
 * Where the calendar went.
 *
 * The holidays table used to be edited in this tab. It became the whole school
 * calendar in 0322 — colours, recurrence, class and department audiences, bulk
 * upload — and none of that fits in a tab beside the bell schedule. The tab
 * stays rather than disappearing, because a school that knows where holidays
 * live should be shown the new door rather than left to hunt for it.
 */
function CalendarPointer({ count }: { count: number }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CalendarDays className="size-4 text-muted-foreground" aria-hidden />
          The calendar moved
        </CardTitle>
        <CardDescription>
          Holidays, exams, sports days, meetings and events are all managed together on
          the school calendar. There they can repeat, carry a colour, and be
          limited to certain classes or departments.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {count === 0
            ? 'Nothing is on the calendar yet.'
            : `${count} ${count === 1 ? 'date is' : 'dates are'} on the calendar.`}{' '}
          Closures declared there still stop attendance counting the day, exactly as they did here.
        </p>
        <Button asChild>
          <Link href="/academics/calendar">
            Open the school calendar
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * The seven-day pattern is saved as a unit, so this keeps local state and
 * writes once rather than firing an action per toggle.
 */
function WorkingWeek({ days, canEdit }: { days: WorkingDayRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState(() =>
    days.map((d) => ({
      weekday: d.weekday as number,
      is_working: d.is_working,
      is_half_day: d.is_half_day,
    })),
  );

  const dirty = state.some(
    (row, index) =>
      row.is_working !== days[index].is_working || row.is_half_day !== days[index].is_half_day,
  );

  const workingCount = state.filter((d) => d.is_working).length;

  function save() {
    startTransition(async () => {
      if (toastResult(await saveWorkingDays({ days: state }), 'Working week saved.')) {
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Working week</CardTitle>
        <CardDescription>
          {workingCount} working {workingCount === 1 ? 'day' : 'days'}. Attendance will not mark
          students absent on a non-working day.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {state.map((day, index) => (
            <div
              key={day.weekday}
              className="flex items-center justify-between gap-4 rounded-lg border p-3"
            >
              <div className="min-w-0">
                <Label htmlFor={`working-${day.weekday}`} className="cursor-pointer">
                  {WEEKDAY_NAMES[day.weekday]}
                </Label>
                {day.is_working && (
                  <label className="mt-1 flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
                    <input
                      type="checkbox"
                      className="size-3.5 accent-current"
                      checked={day.is_half_day}
                      disabled={!canEdit || pending}
                      onChange={(event) =>
                        setState((current) =>
                          current.map((row, i) =>
                            i === index ? { ...row, is_half_day: event.target.checked } : row,
                          ),
                        )
                      }
                    />
                    Half day
                  </label>
                )}
              </div>
              <Switch
                id={`working-${day.weekday}`}
                checked={day.is_working}
                disabled={!canEdit || pending}
                onCheckedChange={(checked) =>
                  setState((current) =>
                    current.map((row, i) =>
                      i === index
                        ? { ...row, is_working: checked, is_half_day: checked && row.is_half_day }
                        : row,
                    ),
                  )
                }
              />
            </div>
          ))}
        </div>

        {canEdit && (
          <div className="flex justify-end">
            <Button type="button" onClick={save} disabled={pending || !dirty}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save working week
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function minutesBetween(start: string, end: string): number {
  const toMinutes = (t: string) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  };
  return toMinutes(end) - toMinutes(start);
}
