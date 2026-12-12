'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowLeftRight, Layers, Loader2, UserRound } from '@/components/icons';
import { toast } from 'sonner';

import { Tickable } from '@/components/shared/board-atoms';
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
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { transferTeacherAssignments } from '@/features/academic-setup/teacher-mapping-actions';
import {
  ALL_SECTIONS,
  holdingsOf,
  type MappingRow,
  type MappingWorkspace,
} from '@/features/academic-setup/teacher-mapping-types';

import { TeacherPicker } from './TeacherPicker';

/**
 * A teacher leaves in October, and somebody has to take their nine subjects.
 *
 * Before this, the only route was one row at a time: open the person, read what
 * they hold, then find each of those rows in the grid and re-pick — nine saves,
 * with the count on the screen as the only confirmation, derived from the very
 * rows being changed. Mid-year staff changes are the commonest thing that
 * happens to a mapping after it is first made, and the screen had no verb for it.
 *
 * ── What it deliberately does not offer ───────────────────────────────────
 * A choice of role. The person taking over leads what the leaver led and assists
 * on what they assisted on; letting the form decide would make one press able to
 * promote a co-teacher on one row and demote them on the next. The server
 * mirrors each allocation's existing roles, and this dialog shows which is which
 * so nothing is a surprise.
 */
export function TransferTeacherDialog({
  open,
  onOpenChange,
  data,
  rows,
  presetStaffId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MappingWorkspace;
  rows: MappingRow[];
  /** Opened from a teacher's own row, so the leaver is already known. */
  presetStaffId?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [fromId, setFromId] = useState<string | null>(presetStaffId ?? null);
  const [toId, setToId] = useState<string | null>(null);
  /** Ids deliberately left behind. Everything is moved unless it is in here. */
  const [held, setHeld] = useState<Set<string>>(new Set());

  const classById = useMemo(
    () => new Map(data.classes.map((cls) => [cls.id, cls])),
    [data.classes],
  );

  const holdings = useMemo(
    () => (fromId ? holdingsOf(data, rows, fromId) : null),
    [data, rows, fromId],
  );

  const from = data.staff.find((person) => person.id === fromId) ?? null;
  const to = data.staff.find((person) => person.id === toId) ?? null;

  const subjectRows = useMemo(
    () => (holdings ? [...holdings.primary, ...holdings.assisting] : []),
    [holdings],
  );

  const chosenSubjects = subjectRows
    .filter((row) => !held.has(row.allocationId))
    .map((row) => row.allocationId);
  const chosenSections = (holdings?.led ?? [])
    .filter(({ section }) => !held.has(section.id))
    .map(({ section }) => section.id);

  const nothingToMove = Boolean(fromId) && subjectRows.length === 0 && (holdings?.led.length ?? 0) === 0;
  const ready =
    Boolean(fromId) &&
    fromId !== toId &&
    (chosenSubjects.length > 0 || chosenSections.length > 0) &&
    !pending;

  const toggle = (id: string) =>
    setHeld((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = () => {
    startTransition(async () => {
      const result = await transferTeacherAssignments({
        from_staff_id: fromId,
        to_staff_id: toId,
        allocation_ids: chosenSubjects,
        section_ids: chosenSections,
      });

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      const { subjects, sections, failed } = result.data;
      const what = [
        subjects > 0 ? `${subjects} subject${subjects === 1 ? '' : 's'}` : null,
        sections > 0 ? `${sections} section${sections === 1 ? '' : 's'}` : null,
      ]
        .filter(Boolean)
        .join(' and ');

      if (failed.length > 0) {
        toast.warning(
          `${what || 'Nothing'} moved — ${failed.length} refused: ${failed
            .slice(0, 2)
            .map((row) => `${row.label} (${row.message})`)
            .join('; ')}`,
        );
      } else {
        toast.success(
          to ? `${what} moved to ${to.name}` : `${from?.name ?? 'That teacher'} taken off ${what}`,
        );
      }

      router.refresh();
      onOpenChange(false);
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 px-6 py-4 text-left" icon={ArrowLeftRight}>
          <DialogTitle>
            Hand over a teacher&apos;s work
          </DialogTitle>
          <DialogDescription>
            Move everything one member of staff is on to a colleague in one press. Whoever takes
            over leads what they led and assists on what they assisted on.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* ---- Who, to whom ---------------------------------------------- */}
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-end">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Leaving</Label>
              <TeacherPicker
                staff={data.staff}
                value={fromId}
                onChange={(staffId) => {
                  setFromId(staffId);
                  setHeld(new Set());
                  if (staffId === toId) setToId(null);
                }}
                disabled={pending}
                placeholder="Whose work is moving"
                showEmployeeNo
                className="w-full"
              />
            </div>

            <ArrowLeftRight
              className="mx-auto mb-2.5 hidden size-4 text-muted-foreground sm:block"
              aria-hidden
            />

            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Taking over</Label>
              <TeacherPicker
                staff={data.staff.filter((person) => person.id !== fromId)}
                value={toId}
                onChange={setToId}
                disabled={pending || !fromId}
                placeholder="Leave empty to clear"
                showEmployeeNo
                className="w-full"
              />
              {/* Said plainly rather than left as an empty field: "no
                  replacement yet" is a real answer and a school should not have
                  to guess that the control accepts it. */}
              <p className="text-xs text-muted-foreground">
                {toId
                  ? 'They take the same role on each row.'
                  : 'With nobody chosen, these become unstaffed.'}
              </p>
            </div>
          </div>

          {/* ---- What moves ------------------------------------------------ */}
          {!fromId && (
            <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              Pick the person whose work is moving and everything they hold is listed here.
            </p>
          )}

          {nothingToMove && (
            <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
              {from?.name} is not on any subject or section in{' '}
              {data.year?.name ?? 'this academic year'}, so there is nothing to hand over.
            </p>
          )}

          {holdings && subjectRows.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>
                  Subjects
                  <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                    {chosenSubjects.length} of {subjectRows.length} moving
                  </span>
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() =>
                    setHeld((current) => {
                      const next = new Set(current);
                      const allHeld = subjectRows.every((row) => next.has(row.allocationId));
                      for (const row of subjectRows) {
                        if (allHeld) next.delete(row.allocationId);
                        else next.add(row.allocationId);
                      }
                      return next;
                    })
                  }
                >
                  {chosenSubjects.length === 0 ? 'Select all' : 'Clear all'}
                </Button>
              </div>

              <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {subjectRows.map((row) => {
                  const leads = holdings.primary.some(
                    (candidate) => candidate.allocationId === row.allocationId,
                  );
                  const moving = !held.has(row.allocationId);
                  return (
                    <div
                      key={row.allocationId}
                      className={cn(
                        'flex items-center gap-2 px-2.5 py-2 transition-colors',
                        moving ? 'bg-card' : 'bg-muted/40',
                      )}
                    >
                      {/* `Tickable`, not `<label><Checkbox/></label>` — a Radix
                          checkbox inside a label forwards activation back into
                          itself and the page stops answering. */}
                      <Tickable
                        on={moving}
                        className="w-auto flex-1"
                        onToggle={() => toggle(row.allocationId)}
                      >
                        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="font-medium">{row.subjectName}</span>
                          <span className="text-xs text-muted-foreground">
                            {row.className}
                            {' · '}
                            {row.wholeClass ? ALL_SECTIONS : row.sectionName}
                          </span>
                        </span>
                      </Tickable>
                      <Badge
                        variant={leads ? 'default' : 'secondary'}
                        className="shrink-0 text-[11px]"
                      >
                        {leads ? 'Subject teacher' : 'Co-teacher'}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {holdings && holdings.led.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <Label>
                  Class teacher of
                  <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                    {chosenSections.length} of {holdings.led.length} moving
                  </span>
                </Label>
              </div>

              {/* Their own block, not one list with the subjects. Replacing
                  somebody's teaching and making somebody else the class teacher
                  of 6A are two decisions, and a school often wants the first
                  without the second. */}
              <div className="divide-y divide-border rounded-lg border border-info/25 bg-info-subtle/25">
                {holdings.led.map(({ section, assistant }) => {
                  const moving = !held.has(section.id);
                  return (
                    <div key={section.id} className="flex items-center gap-2 px-2.5 py-2">
                      <Tickable
                        on={moving}
                        className="w-auto flex-1"
                        onToggle={() => toggle(section.id)}
                      >
                        <span className="flex items-center gap-1.5">
                          <UserRound className="size-3.5 text-info-strong" aria-hidden />
                          <span className="font-medium">
                            {classById.get(section.class_id)?.name ?? '—'} {section.name}
                          </span>
                        </span>
                      </Tickable>
                      <Badge variant={assistant ? 'secondary' : 'info'} className="shrink-0 text-[11px]">
                        {assistant ? 'Second class teacher' : 'Class teacher'}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* ---- What this grants ------------------------------------------ */}
          {to && (chosenSubjects.length > 0 || chosenSections.length > 0) && (
            <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-subtle/30 px-3 py-2.5 text-xs text-warning-foreground">
              <Layers className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                {to.name} will see the register, mark sheet and timetable of every class below, and{' '}
                {from?.name} will stop seeing them. Nothing already marked or entered changes.
              </span>
            </p>
          )}
        </div>

        <DialogFooter className="shrink-0 items-center justify-between gap-3 border-t border-border px-6 py-4 sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {chosenSubjects.length + chosenSections.length === 0
              ? 'Nothing selected'
              : `${chosenSubjects.length} subject${chosenSubjects.length === 1 ? '' : 's'}, ` +
                `${chosenSections.length} section${chosenSections.length === 1 ? '' : 's'}`}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={!ready}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {toId ? 'Hand over' : 'Take off'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
