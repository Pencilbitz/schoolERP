'use client';

import { Coffee, Eraser, Loader2, Plus } from '@/components/icon-set';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';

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
import { clearTimetableDay, saveTimetableEntry } from '@/features/academic-setup/actions';
import { WEEKDAY_SHORT } from '@/features/academic-setup/constants';
import type { StaffOption } from '@/features/academic-setup/constants';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type {
  ClassRow,
  PeriodRow,
  SectionRow,
  SubjectRow,
  TimetableGridRow,
  WorkingDayRow,
} from '@/types/database';

const NONE = '__none__';
const toInputTime = (value: string) => value.slice(0, 5);

interface CellKey {
  weekday: number;
  periodId: string;
}

export function TimetableWorkspace({
  periods,
  classes,
  sections,
  subjects,
  teachers,
  workingDays,
  entries,
  selectedSectionId,
  canEdit,
}: {
  periods: PeriodRow[];
  classes: ClassRow[];
  sections: SectionRow[];
  subjects: SubjectRow[];
  teachers: StaffOption[];
  workingDays: WorkingDayRow[];
  entries: TimetableGridRow[];
  selectedSectionId: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState<CellKey | null>(null);

  const className = useMemo(() => new Map(classes.map((c) => [c.id, c.name])), [classes]);

  /** Sections labelled with their class, so "A" is not ambiguous across 13 classes. */
  const sectionOptions = useMemo(
    () =>
      sections.map((s) => ({
        id: s.id,
        classId: s.class_id,
        label: `${className.get(s.class_id) ?? '—'} ${s.name}`,
      })),
    [sections, className],
  );

  const selectedSection = sections.find((s) => s.id === selectedSectionId);
  const teachingDays = workingDays.filter((d) => d.is_working);

  // Keyed lookup so the grid is O(1) per cell rather than a scan.
  const byCell = useMemo(() => {
    const map = new Map<string, TimetableGridRow>();
    for (const entry of entries) map.set(`${entry.weekday}:${entry.period_id}`, entry);
    return map;
  }, [entries]);

  /** Periods this teacher already occupies, so the dialog can grey them out. */
  const staffBusy = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const entry of entries) {
      if (!entry.staff_id) continue;
      const key = `${entry.weekday}:${entry.period_id}`;
      if (!map.has(entry.staff_id)) map.set(entry.staff_id, new Set());
      map.get(entry.staff_id)!.add(key);
    }
    return map;
  }, [entries]);

  function selectSection(id: string) {
    const next = new URLSearchParams(params.toString());
    next.set('section', id);
    router.push(`?${next.toString()}`);
  }

  const filled = entries.filter((e) => e.subject_id).length;
  const teachingSlots = teachingDays.length * periods.filter((p) => !p.is_break).length;

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="flex flex-wrap items-end gap-4">
          <div className="min-w-56 space-y-2">
            <Label htmlFor="section-picker">Section</Label>
            <Select value={selectedSectionId} onValueChange={selectSection}>
              <SelectTrigger id="section-picker" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sectionOptions.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">Filled</p>
            <p className="font-medium tabular-nums">
              {filled} / {teachingSlots} teaching slots
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-surface">
                  <th className="sticky left-0 z-10 min-w-32 bg-surface px-3 py-2 text-left font-medium">
                    Period
                  </th>
                  {teachingDays.map((day) => (
                    <th key={day.weekday} className="min-w-40 px-3 py-2 text-left font-medium">
                      {WEEKDAY_SHORT[day.weekday]}
                      {day.is_half_day && (
                        <span className="ml-1 text-xs font-normal text-muted-foreground">
                          ½
                        </span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {periods.map((period) => (
                  <tr key={period.id} className="border-t">
                    <th className="sticky left-0 z-10 bg-background px-3 py-2 text-left align-top font-normal">
                      <p className="flex items-center gap-1.5 font-medium">
                        {period.is_break && (
                          <Coffee className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                        )}
                        {period.name}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {toInputTime(period.start_time)}–{toInputTime(period.end_time)}
                      </p>
                    </th>

                    {teachingDays.map((day) => {
                      const entry = byCell.get(`${day.weekday}:${period.id}`);

                      if (period.is_break) {
                        return (
                          <td
                            key={day.weekday}
                            className="bg-surface px-3 py-2 text-center text-xs text-muted-foreground"
                          >
                            Break
                          </td>
                        );
                      }

                      return (
                        <td key={day.weekday} className="p-1 align-top">
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() =>
                              setEditing({ weekday: day.weekday, periodId: period.id })
                            }
                            className={cn(
                              'w-full rounded-md border px-2 py-1.5 text-left transition-colors',
                              entry?.subject_id
                                ? 'border-transparent bg-primary-subtle hover:bg-primary/15'
                                : 'border-dashed text-muted-foreground hover:bg-accent',
                              !canEdit && 'cursor-default hover:bg-transparent',
                            )}
                          >
                            {entry?.subject_id ? (
                              <>
                                <p className="truncate font-medium">{entry.subject_name}</p>
                                <p className="truncate text-xs text-muted-foreground">
                                  {entry.staff_name ?? 'No teacher'}
                                  {entry.room ? ` · ${entry.room}` : ''}
                                </p>
                              </>
                            ) : (
                              <span className="flex items-center gap-1 text-xs">
                                {canEdit && <Plus className="size-3" aria-hidden />}
                                Free
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                    {/* No empty trailing column: it held nothing, and the
                        Break rows and the cards stopped 48px short of the
                        header row's right edge because of it. */}
                  </tr>
                ))}
              </tbody>

              {canEdit && (
                <tfoot>
                  <tr className="border-t bg-surface">
                    <td className="sticky left-0 z-10 bg-surface px-3 py-2 text-xs text-muted-foreground">
                      Clear a day
                    </td>
                    {teachingDays.map((day) => (
                      <td key={day.weekday} className="px-3 py-2">
                        <ConfirmDialog
                          title={`Clear ${WEEKDAY_SHORT[day.weekday]}?`}
                          description="Every entry for this day in this section is removed."
                          confirmLabel="Clear the day"
                          destructive
                          onConfirm={() =>
                            startTransition(async () => {
                              const result = await clearTimetableDay(
                                selectedSectionId,
                                day.weekday,
                              );
                              if (toastResult(result, 'Day cleared.')) router.refresh();
                            })
                          }
                          trigger={
                            <Button variant="ghost" size="sm" disabled={pending}>
                              <Eraser className="size-3.5" aria-hidden />
                            </Button>
                          }
                        />
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </CardContent>
      </Card>

      {editing && selectedSection && (
        <SlotDialog
          cell={editing}
          entry={byCell.get(`${editing.weekday}:${editing.periodId}`)}
          period={periods.find((p) => p.id === editing.periodId)!}
          sectionId={selectedSectionId}
          classId={selectedSection.class_id}
          subjects={subjects}
          teachers={teachers}
          staffBusy={staffBusy}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function SlotDialog({
  cell,
  entry,
  period,
  sectionId,
  classId,
  subjects,
  teachers,
  staffBusy,
  onClose,
}: {
  cell: CellKey;
  entry?: TimetableGridRow;
  period: PeriodRow;
  sectionId: string;
  classId: string;
  subjects: SubjectRow[];
  teachers: StaffOption[];
  staffBusy: Map<string, Set<string>>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [subjectId, setSubjectId] = useState(entry?.subject_id ?? NONE);
  const [staffId, setStaffId] = useState(entry?.staff_id ?? NONE);
  const [room, setRoom] = useState(entry?.room ?? '');

  const slotKey = `${cell.weekday}:${cell.periodId}`;

  function save() {
    startTransition(async () => {
      const result = await saveTimetableEntry({
        section_id: sectionId,
        class_id: classId,
        period_id: cell.periodId,
        weekday: cell.weekday,
        subject_id: subjectId === NONE ? '' : subjectId,
        staff_id: staffId === NONE ? '' : staffId,
        room,
      });

      if (toastResult(result, 'Timetable updated.')) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {WEEKDAY_SHORT[cell.weekday]} · {period.name}
          </DialogTitle>
          <DialogDescription>
            {toInputTime(period.start_time)}–{toInputTime(period.end_time)}. Clear both fields to
            free the slot.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="slot-subject">Subject</Label>
            <Select value={subjectId} onValueChange={setSubjectId}>
              <SelectTrigger id="slot-subject" className="w-full">
                <SelectValue placeholder="Free period" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Free period</SelectItem>
                {subjects
                  .filter((s) => s.is_active)
                  .map((subject) => (
                    <SelectItem key={subject.id} value={subject.id}>
                      {subject.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="slot-teacher">Teacher</Label>
            <Select value={staffId} onValueChange={setStaffId}>
              <SelectTrigger id="slot-teacher" className="w-full">
                <SelectValue placeholder="Unassigned" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Unassigned</SelectItem>
                {teachers.map((teacher) => {
                  // Busy elsewhere in this same slot — flagged here, and refused
                  // by the database if it is attempted anyway.
                  const busy =
                    staffBusy.get(teacher.id)?.has(slotKey) === true &&
                    entry?.staff_id !== teacher.id;

                  return (
                    <SelectItem key={teacher.id} value={teacher.id} disabled={busy}>
                      {teacher.name}
                      {busy && ' — already teaching'}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="slot-room">Room</Label>
            <Input
              id="slot-room"
              value={room}
              onChange={(event) => setRoom(event.target.value)}
              placeholder="Lab 2"
            />
          </div>

          {subjectId === NONE && staffId === NONE && entry && (
            <Badge variant="outline">Saving will clear this slot</Badge>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
