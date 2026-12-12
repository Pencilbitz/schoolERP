'use client';

import { useMemo } from 'react';
import { Layers, Plus, UserRound } from '@/components/icons';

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
import { cn } from '@/lib/utils';
import {
  ALL_SECTIONS,
  type MappingRow,
  type MappingStaff,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

import { AddTeacherButton, TeacherChip, TeacherPicker } from './TeacherPicker';
import { useMappingWrites, withAssistant, withoutTeacher } from './useMappingWrites';

/**
 * One section, subject by subject.
 *
 * What changed, beyond the look: the old drawer had a single multi-select per
 * subject and decided the role by arithmetic — whoever was ticked first became
 * the subject teacher and everybody after them an assistant. Untick the first
 * one and the person who signs the report card changed silently. Here the two
 * roles are two controls, because they are two different things: the subject
 * teacher is mirrored onto `class_subjects.staff_id` and is the name on the
 * report card, and a co-teacher gets the same sight of the register without
 * being that.
 *
 * The class teachers sit at the top of the same drawer, because "who takes 6B"
 * is one question and answering it on two screens is how one of them ends up
 * out of date.
 */
export function MappingDrawer({
  open,
  onOpenChange,
  data,
  rows,
  classId,
  sectionId,
  staffById,
  onAllocateMore,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MappingWorkspace;
  rows: MappingRow[];
  classId: string;
  sectionId: string | null;
  staffById: Map<string, MappingStaff>;
  onAllocateMore?: () => void;
}) {
  const { pending, setTeachers, setClassTeachers } = useMappingWrites();

  const cls = data.classes.find((row) => row.id === classId);
  const section = sectionId ? data.sections.find((row) => row.id === sectionId) : null;

  /**
   * A section's own subjects and the class's whole-class ones; a whole-class
   * view shows only the latter. Either way each allocation appears once, which
   * is what makes "removing a teacher from 6B" mean what it says.
   */
  const subjectRows = useMemo(
    () =>
      rows.filter((row) =>
        row.classId !== classId
          ? false
          : sectionId
            ? row.sectionId === sectionId || row.wholeClass
            : row.wholeClass,
      ),
    [rows, classId, sectionId],
  );

  const staffed = subjectRows.filter((row) => row.mapped).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 px-6 py-4 text-left">
          <DialogTitle className="flex items-center gap-2">
            {cls?.name ?? 'Class'}
            <span className="text-muted-foreground">·</span>
            <span>{section?.name ?? ALL_SECTIONS}</span>
          </DialogTitle>
          <DialogDescription>
            {staffed} of {subjectRows.length} subject{subjectRows.length === 1 ? '' : 's'} have a
            teacher. A co-teacher sees the same register and mark sheet as the subject teacher.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* ---- Who takes the section --------------------------------- */}
          {section && (
            <div className="rounded-lg border border-info/25 bg-info-subtle/40 p-4">
              <p className="flex items-center gap-2 text-sm font-medium">
                <UserRound className="size-4 text-info-strong" aria-hidden />
                Class teacher of {cls?.name} {section.name}
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  Class teacher
                  <TeacherPicker
                    staff={data.staff}
                    value={section.class_teacher_id}
                    onChange={(staffId) =>
                      setClassTeachers(
                        section.id,
                        staffId,
                        staffId ? section.assistant_class_teacher_id : null,
                      )
                    }
                    disabled={!data.canEdit || pending}
                    placeholder="Name a class teacher"
                    className="bg-card"
                  />
                </label>
                <label className="space-y-1.5 text-xs text-muted-foreground">
                  Second class teacher
                  <TeacherPicker
                    staff={data.staff.filter((person) => person.id !== section.class_teacher_id)}
                    value={section.assistant_class_teacher_id}
                    onChange={(staffId) =>
                      setClassTeachers(section.id, section.class_teacher_id, staffId)
                    }
                    disabled={!data.canEdit || pending || !section.class_teacher_id}
                    placeholder={
                      section.class_teacher_id ? 'Nobody yet' : 'Name the class teacher first'
                    }
                    className="bg-card"
                  />
                </label>
              </div>
            </div>
          )}

          {/* ---- Subject by subject ------------------------------------- */}
          <div className="space-y-2">
            {subjectRows.map((row) => (
              <div
                key={row.allocationId}
                className={cn(
                  'rounded-lg border p-3 transition-colors',
                  row.mapped ? 'border-border' : 'border-warning/30 bg-warning-subtle/25',
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-2 font-medium">
                      {row.subjectName}
                      {row.subjectCode && (
                        <span className="text-xs font-normal text-muted-foreground">
                          {row.subjectCode}
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {row.wholeClass && (
                        <Badge variant="secondary" className="gap-1 text-[11px]">
                          <Layers className="size-3" aria-hidden />
                          Every section
                        </Badge>
                      )}
                      {row.isElective && (
                        <Badge variant="outline" className="text-[11px]">
                          Elective
                        </Badge>
                      )}
                      {row.isCoScholastic && (
                        <Badge variant="outline" className="text-[11px]">
                          Co-scholastic
                        </Badge>
                      )}
                      {row.weeklyPeriods > 0 && <span>{row.weeklyPeriods} periods a week</span>}
                    </p>
                  </div>

                  <div className="w-56 shrink-0">
                    <TeacherPicker
                      staff={data.staff}
                      value={row.primary[0]?.id ?? null}
                      onChange={(staffId) =>
                        setTeachers(
                          row.allocationId,
                          staffId,
                          row.assistants
                            .map((person) => person.id)
                            .filter((id) => id !== staffId),
                          staffId ? 'Subject teacher set' : 'Subject teacher cleared',
                        )
                      }
                      disabled={!data.canEdit || pending}
                      placeholder="Assign subject teacher"
                      taken={row.assistants.map((person) => person.id)}
                      variant={row.mapped ? 'outline' : 'dashed'}
                    />
                  </div>
                </div>

                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2.5">
                  <span className="text-xs text-muted-foreground">Co-teachers</span>
                  {row.assistants.map((person) => (
                    <TeacherChip
                      key={person.id}
                      staff={person}
                      tone="muted"
                      disabled={!data.canEdit || pending}
                      onRemove={() => {
                        const next = withoutTeacher(row, person.id);
                        setTeachers(
                          row.allocationId,
                          next.primary,
                          next.assistants,
                          `${person.name} taken off ${row.subjectName}`,
                        );
                      }}
                    />
                  ))}
                  <AddTeacherButton
                    staff={data.staff}
                    exclude={[
                      ...row.assistants.map((person) => person.id),
                      ...row.primary.map((person) => person.id),
                    ]}
                    disabled={!data.canEdit || pending}
                    label={row.assistants.length === 0 ? 'Add co-teacher' : 'Add another'}
                    onAdd={(staffId) => {
                      const next = withAssistant(row, staffId);
                      setTeachers(
                        row.allocationId,
                        next.primary,
                        next.assistants,
                        `${staffById.get(staffId)?.name ?? 'Teacher'} added to ${row.subjectName}`,
                      );
                    }}
                  />
                </div>
              </div>
            ))}

            {subjectRows.length === 0 && (
              <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
                <p className="text-sm font-medium">No subject is allocated here yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Give this class its subjects and they appear here, ready to be staffed.
                </p>
                {onAllocateMore && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="mt-3 gap-1.5"
                    disabled={!data.canEdit}
                    onClick={onAllocateMore}
                  >
                    <Plus className="size-4" aria-hidden />
                    Allocate subjects
                  </Button>
                )}
              </div>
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
