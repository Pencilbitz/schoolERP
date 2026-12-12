'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Check, History, Loader2, TriangleAlert, Undo2 } from '@/components/icon-set';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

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
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states';
import { loadSchoolRevert, revertWholeSchool } from '@/features/promotion/actions';
import { groupRevert, nameKey, type RevertClass } from '@/features/promotion/school-plan';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { SchoolRevertHeld } from '@/types/database';

import { Notice } from './notice';
import { plural, Tally } from './plan-parts';
import { describeRevert, holders } from './revert-copy';
import type { SessionRecord } from './types';

/** How many held names a class lists before it says "and N more". */
const NAMES_SHOWN = 6;

/**
 * The "Undo whole school promotion" button and the popup it opens.
 *
 * The mirror of the promote popup: every class promoted into this year, the
 * class and section each group goes back to, and — because this one deletes —
 * who is being kept and why, named, before the button can be pressed.
 */
export function SchoolRevertDialog({
  sessionId,
  sessionName,
  sessions,
  classOrder,
  disabled,
  onReverted,
}: {
  /** The year students were promoted INTO — the one being undone. */
  sessionId: string;
  sessionName: string;
  sessions: SessionRecord[];
  /** That year's classes in the school's order. */
  classOrder: string[];
  disabled?: boolean;
  onReverted: () => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="outline"
        onClick={() => setOpen(true)}
        disabled={disabled}
        className="shrink-0 border-destructive/40 text-destructive hover:bg-destructive-subtle hover:text-destructive"
      >
        <Undo2 className="size-4" aria-hidden />
        Undo whole school promotion
      </Button>

      <DialogContent className="flex flex-col sm:max-w-4xl">
        <DialogHeader tone="destructive" icon={Undo2}>
          <DialogTitle>Undo the whole school&apos;s promotion</DialogTitle>
          <DialogDescription>
            Students promoted into {sessionName} go back to the class and section they had before.
          </DialogDescription>
        </DialogHeader>

        {open && (
          <SchoolRevertPlan
            key={sessionId}
            sessionId={sessionId}
            sessionName={sessionName}
            sessions={sessions}
            classOrder={classOrder}
            onClose={() => setOpen(false)}
            onReverted={() => {
              setOpen(false);
              onReverted();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SchoolRevertPlan({
  sessionId,
  sessionName,
  sessions,
  classOrder,
  onClose,
  onReverted,
}: {
  sessionId: string;
  sessionName: string;
  sessions: SessionRecord[];
  classOrder: string[];
  onClose: () => void;
  onReverted: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [understood, setUnderstood] = useState(false);

  const query = useQuery({
    queryKey: ['school-revert', sessionId],
    // Who is held changes the moment a register is marked; never reuse a read.
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const result = await loadSchoolRevert({ sessionId });
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
  });

  const classes = useMemo(
    () => (query.data ? groupRevert(query.data.groups, classOrder) : []),
    [query.data, classOrder],
  );

  const heldByClass = useMemo(() => {
    const map = new Map<string, SchoolRevertHeld[]>();
    for (const child of query.data?.held ?? []) {
      const key = nameKey(child.class_name);
      map.set(key, [...(map.get(key) ?? []), child]);
    }
    return map;
  }, [query.data]);

  const sessionNameOf = (id: string) =>
    sessions.find((s) => s.id === id)?.name ?? 'the previous year';

  const going = classes.filter((row) => row.ready > 0 && !unticked.has(row.key));
  const skipped = classes.filter((row) => row.ready > 0 && unticked.has(row.key));
  const goingStudents = going.reduce((sum, row) => sum + row.ready, 0);
  const skippedStudents = skipped.reduce((sum, row) => sum + row.ready, 0);
  const heldTotal = query.data?.held_total ?? 0;
  const heldTables = [...new Set((query.data?.held ?? []).flatMap((child) => child.held_by))];

  // The year(s) they go back to — one, unless the school promoted from two.
  const backYears = [
    ...new Set(going.flatMap((row) => row.lines.map((line) => line.fromSessionId))),
  ].map(sessionNameOf);
  const backYear = backYears.length > 0 ? backYears.join(' and ') : 'the previous year';

  function setTicked(classKey: string, ticked: boolean) {
    setUnticked((prev) => {
      const next = new Set(prev);
      if (ticked) next.delete(classKey);
      else next.add(classKey);
      return next;
    });
  }

  function confirm() {
    startTransition(async () => {
      const result = await revertWholeSchool({
        sessionId,
        classes: going.map((row) => row.name),
      });

      if (!result.ok) {
        toastResult(result);
        return;
      }

      // "0 undone" is a warning, not a green tick — see the class-by-class undo.
      const message = describeRevert(result.data);
      if (result.data.reverted === 0) toast.warning(message);
      else toast.success(message);
      onReverted();
    });
  }

  if (query.isPending) return <LoadingState label="Checking every promoted student…" />;

  if (query.isError) {
    return (
      <ErrorState
        title="The promotions could not be read"
        description={query.error.message}
        onRetry={() => query.refetch()}
      />
    );
  }

  if (classes.length === 0) {
    return (
      <EmptyState
        icon={History}
        title={`Nobody was promoted into ${sessionName}`}
        description="Students admitted directly into a year have no promotion to undo."
      />
    );
  }

  return (
    <>
      <div className="grid gap-2.5 sm:grid-cols-3">
        <Tally
          label="Going back"
          value={plural(goingStudents, 'student')}
          hint={`${plural(going.length, 'class', 'classes')} back to ${backYear}`}
          tone="destructive"
        />
        <Tally
          label={`Kept in ${sessionName}`}
          value={plural(heldTotal, 'student')}
          hint={heldTotal > 0 ? `Already have ${holders(heldTables)}` : 'Nobody is held back'}
          tone={heldTotal > 0 ? 'warning' : 'neutral'}
        />
        <Tally
          label="Not ticked"
          value={plural(skippedStudents, 'student')}
          hint={
            skipped.length > 0
              ? skipped.map((row) => row.name).join(', ')
              : 'Every class is ticked'
          }
          tone="neutral"
        />
      </div>

      <Notice tone="destructive">
        Undo <strong>deletes</strong> each student&apos;s {sessionName} record and reopens their{' '}
        {backYear} record, in the class and section they had before. Anything entered on the{' '}
        {sessionName} record since the promotion — a section change, a roll number, edited details —
        is lost.
      </Notice>

      {heldTotal > 0 && (
        <Notice tone="warning">
          <strong>{plural(heldTotal, 'student')}</strong> will stay in {sessionName}: they already
          have {holders(heldTables)} there, and undo never deletes those. The rest of their class
          still goes back. They are named in their class below.
        </Notice>
      )}

      <ul className="space-y-2.5">
        {classes.map((row) => (
          <RevertRow
            key={row.key}
            row={row}
            ticked={!unticked.has(row.key)}
            held={heldByClass.get(row.key) ?? []}
            sessionName={sessionName}
            sessionNameOf={sessionNameOf}
            disabled={pending}
            onTicked={(ticked) => setTicked(row.key, ticked)}
          />
        ))}
      </ul>

      <DialogFooter className="items-center sm:justify-between">
        <label className="flex max-w-xl cursor-pointer items-start gap-2.5 text-sm">
          <Checkbox
            checked={understood}
            onCheckedChange={(checked) => setUnderstood(checked === true)}
            disabled={pending || going.length === 0}
            className="mt-0.5"
          />
          <span>
            {going.length > 0 ? (
              <>
                Send <strong>{plural(goingStudents, 'student')}</strong> in{' '}
                {plural(going.length, 'class', 'classes')} back to {backYear}, and delete their{' '}
                {sessionName} records.
              </>
            ) : (
              'Tick at least one class to undo.'
            )}
          </span>
        </label>
        <div className="flex flex-col-reverse gap-2 sm:flex-row">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={confirm}
            disabled={pending || going.length === 0 || !understood}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Undo {plural(goingStudents, 'promotion')}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

/* -------------------------------------------------------------------------- */

function RevertRow({
  row,
  ticked,
  held,
  sessionName,
  sessionNameOf,
  disabled,
  onTicked,
}: {
  row: RevertClass;
  ticked: boolean;
  held: SchoolRevertHeld[];
  sessionName: string;
  sessionNameOf: (id: string) => string;
  disabled: boolean;
  onTicked: (ticked: boolean) => void;
}) {
  const checkboxId = `school-revert-${row.key}`;
  const nothingToUndo = row.ready === 0;
  const included = ticked && !nothingToUndo;
  const backYear = [...new Set(row.lines.map((line) => line.fromSessionId))]
    .map(sessionNameOf)
    .join(' and ');

  const shownNames = held.slice(0, NAMES_SHOWN).map((child) => child.name);
  const moreNames = row.held - shownNames.length;
  const heldTables = [...new Set(held.flatMap((child) => child.held_by))];

  return (
    <li
      className={cn(
        'rounded-lg border p-3 transition-colors sm:p-3.5',
        included ? 'border-destructive/30 bg-card' : 'border-dashed border-border bg-muted/30',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Checkbox
          id={checkboxId}
          checked={included}
          disabled={disabled || nothingToUndo}
          onCheckedChange={(checked) => onTicked(checked === true)}
          aria-label={`Undo ${row.name}`}
        />
        <label
          htmlFor={checkboxId}
          className={cn(
            'flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-2',
            !included && 'text-muted-foreground',
          )}
        >
          <span className="truncate font-medium">{row.name}</span>
          <span className="text-xs text-muted-foreground">{sessionName}</span>
          {row.ready > 0 && (
            <Badge variant="secondary" className="tabular-nums">
              {plural(row.ready, 'student')} going back
            </Badge>
          )}
          {row.held > 0 && (
            <Badge variant="warning" className="tabular-nums">
              <TriangleAlert className="size-3" aria-hidden />
              {plural(row.held, 'student')} kept
            </Badge>
          )}
        </label>

        <span className="flex shrink-0 items-center gap-2 text-sm">
          <ArrowRight className="size-4 text-muted-foreground" aria-hidden />
          <span className="text-xs text-muted-foreground">back to</span>
          <span className="font-medium">{row.backTo.join(', ')}</span>
          <span className="text-xs text-muted-foreground">{backYear}</span>
        </span>
      </div>

      {nothingToUndo ? (
        <p className="mt-2 pl-7 text-xs text-muted-foreground">
          Everyone here already has records in {sessionName}, so nothing in this class can be undone.
        </p>
      ) : (
        <div className="mt-2.5 space-y-1.5 pl-7">
          {row.lines
            .filter((line) => line.ready > 0)
            .map((line) => (
              <div
                key={`${line.section ?? ''}|${line.fromClass}|${line.fromSection ?? ''}`}
                className={cn(
                  'flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md bg-surface/60 px-2.5 py-1.5 text-sm',
                  !included && 'opacity-60',
                )}
              >
                <span className="w-28 shrink-0 font-medium">
                  {line.section ? `Section ${line.section}` : 'No section'}
                </span>
                <span className="w-24 shrink-0 text-xs text-muted-foreground tabular-nums">
                  {plural(line.ready, 'student')}
                </span>
                <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="font-medium">
                  {line.fromClass}
                  {line.fromSection ? ` – Section ${line.fromSection}` : ' – no section'}
                </span>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  {line.changesSection ? (
                    <>
                      <Undo2 className="size-3.5" aria-hidden />
                      Back to their old section
                    </>
                  ) : (
                    <>
                      <Check className="size-3.5 text-success-strong" aria-hidden />
                      Same section
                    </>
                  )}
                </span>
              </div>
            ))}
        </div>
      )}

      {row.held > 0 && (
        <div className="mt-1.5 pl-7">
          <p className="flex items-start gap-1.5 rounded-md bg-warning-subtle/60 px-2.5 py-1.5 text-xs">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-strong" aria-hidden />
            <span>
              <strong>Staying in {sessionName}</strong>
              {heldTables.length > 0 && <> (already have {holders(heldTables)})</>}:{' '}
              {shownNames.length > 0 ? shownNames.join(', ') : plural(row.held, 'student')}
              {shownNames.length > 0 && moreNames > 0 && ` and ${plural(moreNames, 'more', 'more')}`}
              .
            </span>
          </p>
        </div>
      )}
    </li>
  );
}
