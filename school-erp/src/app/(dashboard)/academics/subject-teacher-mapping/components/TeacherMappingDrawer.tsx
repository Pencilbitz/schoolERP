'use client';

import { useId, useMemo, useState } from 'react';
import { Layers, Plus, Trash2, UserRound } from '@/components/icons';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import {
  ALL_SECTIONS,
  rowsForTeacher,
  sectionsLedBy,
  type MappingClass,
  type MappingRow,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

import { useMappingWrites, withAssistant, withPrimary, withoutTeacher } from './useMappingWrites';

const WHOLE_CLASS = '__whole_class__';

/**
 * One teacher, and everything they are on.
 *
 * Two things the old drawer got wrong are worth naming, because both were
 * invisible on screen. It assigned every new subject as `is_primary`, so
 * putting a second teacher on a class's Mathematics quietly took the subject
 * off the first one — the mirror trigger moves the flag, and neither name
 * changed colour to say so. And its section dropdown only ever listed real
 * sections, so a subject the whole class takes together could not be reached
 * from this side of the screen at all.
 *
 * Here the role is chosen, not inferred, and a whole-class subject is an
 * option in the same list as the sections.
 */
export function TeacherMappingDrawer({
  open,
  onOpenChange,
  data,
  rows,
  staffId,
  classById,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MappingWorkspace;
  rows: MappingRow[];
  staffId: string;
  classById: Map<string, MappingClass>;
}) {
  const { pending, setTeachers, setClassTeachers } = useMappingWrites();

  const [classId, setClassId] = useState('');
  const [sectionKey, setSectionKey] = useState('');
  const [allocationId, setAllocationId] = useState('');
  const [role, setRole] = useState<'primary' | 'assistant'>('primary');
  /* Prefix for the three field ids below — plain 'class'/'section' would
     collide with any other picker on the page behind the drawer. */
  const fieldId = useId();

  const teacher = data.staff.find((person) => person.id === staffId);
  const mine = useMemo(() => rowsForTeacher(rows, staffId), [rows, staffId]);
  const led = useMemo(() => sectionsLedBy(data, staffId), [data, staffId]);

  const sections = useMemo(
    () => data.sections.filter((section) => section.class_id === classId),
    [data.sections, classId],
  );

  /** What this class offers for the chosen target, minus what they already have. */
  const available = useMemo(() => {
    if (!classId || !sectionKey) return [];
    const sectionId = sectionKey === WHOLE_CLASS ? null : sectionKey;
    return rows.filter(
      (row) =>
        row.classId === classId &&
        row.sectionId === sectionId &&
        !mine.some((row2) => row2.allocationId === row.allocationId),
    );
  }, [rows, classId, sectionKey, mine]);

  const grouped = useMemo(() => {
    const byClass = new Map<string, MappingRow[]>();
    for (const row of mine) {
      const list = byClass.get(row.classId) ?? [];
      list.push(row);
      byClass.set(row.classId, list);
    }
    return [...byClass.entries()];
  }, [mine]);

  const add = () => {
    const row = rows.find((candidate) => candidate.allocationId === allocationId);
    if (!row) return;

    const next = role === 'primary' ? withPrimary(row, staffId) : withAssistant(row, staffId);
    const displaced =
      role === 'primary' && row.primary[0] && row.primary[0].id !== staffId ? row.primary[0] : null;

    setTeachers(
      row.allocationId,
      next.primary,
      next.assistants,
      displaced
        ? `${teacher?.name ?? 'Teacher'} now takes ${row.subjectName} — ${displaced.name} is no longer the subject teacher`
        : `${row.subjectName} added`,
    );
    setAllocationId('');
  };

  if (!teacher) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 px-6 py-4 text-left">
          <DialogTitle>{teacher.name}</DialogTitle>
          <DialogDescription>
            {[teacher.employee_no, teacher.designation ?? teacher.department]
              .filter(Boolean)
              .join(' · ') || 'Staff member'}{' '}
            — {mine.length} subject{mine.length === 1 ? '' : 's'}, {led.length} section
            {led.length === 1 ? '' : 's'} as class teacher
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* ---- Class teacher of ------------------------------------------ */}
          {led.length > 0 && (
            <div className="rounded-lg border border-info/25 bg-info-subtle/40 p-4">
              <p className="flex items-center gap-2 text-sm font-medium">
                <UserRound className="size-4 text-info-strong" aria-hidden />
                Class teacher
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {led.map(({ section, assistant }) => (
                  <span
                    key={section.id}
                    className="inline-flex items-center gap-1.5 rounded-full bg-card px-2.5 py-1 text-xs font-medium ring-1 ring-info/25 ring-inset"
                  >
                    {classById.get(section.class_id)?.name ?? '—'} {section.name}
                    {assistant && <span className="text-muted-foreground">second</span>}
                    {data.canEdit && (
                      <button
                        type="button"
                        disabled={pending}
                        aria-label={`Remove as class teacher of ${section.name}`}
                        onClick={() =>
                          setClassTeachers(
                            section.id,
                            assistant ? section.class_teacher_id : null,
                            // Either way the second class teacher goes: taking
                            // this person off IS removing the second one, and
                            // dropping the first takes the second with it —
                            // a deputy for nobody is not a state a section is
                            // allowed to be in.
                            null,
                            'Class teacher updated',
                          )
                        }
                        className="rounded-full p-0.5 opacity-60 hover:bg-muted hover:opacity-100"
                      >
                        <Trash2 className="size-3" aria-hidden />
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* ---- Add a subject --------------------------------------------- */}
          {data.canEdit && (
            <div className="space-y-3 rounded-lg border border-border p-4">
              <p className="text-sm font-semibold">Put {teacher.name.split(' ')[0]} on a subject</p>

              <div className="grid gap-2.5 sm:grid-cols-3">
                {/* Caption and trigger are SIBLINGS tied by `htmlFor`. A Radix
                    trigger is a `<button>`, and a label wrapped round one
                    forwards clicks back into it — see `Tickable` in
                    `components/shared/board-atoms`. */}
                <div className="space-y-1.5">
                  <Label htmlFor={`${fieldId}-class`} className="text-xs text-muted-foreground">
                    Class
                  </Label>
                  <Select
                    value={classId}
                    onValueChange={(value) => {
                      setClassId(value);
                      setSectionKey('');
                      setAllocationId('');
                    }}
                  >
                    <SelectTrigger id={`${fieldId}-class`} className="w-full">
                      <SelectValue placeholder="Class" />
                    </SelectTrigger>
                    <SelectContent>
                      {data.classes.map((cls) => (
                        <SelectItem key={cls.id} value={cls.id}>
                          {cls.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${fieldId}-section`} className="text-xs text-muted-foreground">
                    Section
                  </Label>
                  <Select
                    value={sectionKey}
                    onValueChange={(value) => {
                      setSectionKey(value);
                      setAllocationId('');
                    }}
                    disabled={!classId}
                  >
                    <SelectTrigger id={`${fieldId}-section`} className="w-full">
                      <SelectValue placeholder="Section" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={WHOLE_CLASS}>{ALL_SECTIONS}</SelectItem>
                      {sections.map((section) => (
                        <SelectItem key={section.id} value={section.id}>
                          {section.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor={`${fieldId}-subject`} className="text-xs text-muted-foreground">
                    Subject
                  </Label>
                  <Select
                    value={allocationId}
                    onValueChange={setAllocationId}
                    disabled={!sectionKey}
                  >
                    <SelectTrigger id={`${fieldId}-subject`} className="w-full">
                      <SelectValue placeholder={available.length ? 'Subject' : 'Nothing left'} />
                    </SelectTrigger>
                    <SelectContent>
                      {available.map((row) => (
                        <SelectItem key={row.allocationId} value={row.allocationId}>
                          {row.subjectName}
                          {row.primary[0] && ` — now ${row.primary[0].name}`}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex gap-1 rounded-md border border-border p-0.5">
                  {(
                    [
                      ['primary', 'Subject teacher'],
                      ['assistant', 'Co-teacher'],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setRole(value)}
                      className={cn(
                        'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                        role === value
                          ? 'bg-primary text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <Button size="sm" onClick={add} disabled={!allocationId || pending} className="gap-1.5">
                  <Plus className="size-4" aria-hidden />
                  Add
                </Button>
              </div>

              {role === 'primary' &&
                allocationId &&
                rows.find((row) => row.allocationId === allocationId)?.primary[0] && (
                  <p className="text-xs text-warning-strong">
                    {rows.find((row) => row.allocationId === allocationId)?.primary[0]?.name} is the
                    subject teacher of that class at the moment and will be replaced. Add as a
                    co-teacher to keep them both.
                  </p>
                )}
            </div>
          )}

          {/* ---- What they are on ------------------------------------------ */}
          <div className="space-y-3">
            <p className="text-sm font-semibold">
              Subjects ({mine.length})
            </p>

            {grouped.map(([groupClassId, groupRows]) => (
              <div key={groupClassId} className="overflow-hidden rounded-lg border border-border">
                <p className="border-b border-border bg-surface/60 px-3 py-2 text-xs font-medium text-muted-foreground">
                  {classById.get(groupClassId)?.name ?? 'Class'}
                </p>
                <div className="divide-y divide-border">
                  {groupRows.map((row) => {
                    const isPrimary = row.primary.some((person) => person.id === staffId);
                    return (
                      <div
                        key={row.allocationId}
                        className="flex items-center justify-between gap-3 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{row.subjectName}</p>
                          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                            {row.wholeClass ? (
                              <>
                                <Layers className="size-3" aria-hidden />
                                {ALL_SECTIONS}
                              </>
                            ) : (
                              `Section ${row.sectionName}`
                            )}
                            {row.weeklyPeriods > 0 && <span>· {row.weeklyPeriods} periods</span>}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <Badge variant={isPrimary ? 'default' : 'secondary'} className="text-[11px]">
                            {isPrimary ? 'Subject teacher' : 'Co-teacher'}
                          </Badge>
                          {data.canEdit && (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={pending}
                              aria-label={`Take off ${row.subjectName}`}
                              onClick={() => {
                                const next = withoutTeacher(row, staffId);
                                setTeachers(
                                  row.allocationId,
                                  next.primary,
                                  next.assistants,
                                  `Taken off ${row.subjectName}`,
                                );
                              }}
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 className="size-4" aria-hidden />
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {mine.length === 0 && (
              <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                {teacher.name} is not on any subject yet.
              </p>
            )}
          </div>
        </div>

        <DialogFooter className="shrink-0 border-t border-border px-6 py-4">
          <Button onClick={() => onOpenChange(false)}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
