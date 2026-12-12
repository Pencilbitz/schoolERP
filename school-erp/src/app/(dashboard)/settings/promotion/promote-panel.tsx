'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowRight, CircleCheck, Clock3, Loader2, School, UploadCloud, Users } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState, ErrorState, LoadingState } from '@/components/shared/states';
import { loadPromotable, promoteStudents } from '@/features/promotion/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { PromotionKind } from '@/types/database';

import { Notice } from './notice';
import { SchoolPromotionDialog } from './school-promotion-dialog';
import {
  SelectionHeader,
  SelectionList,
  matchesSearch,
  useRowSelection,
  type SelectableStudent,
} from './selection-list';
import type { ClassRecord, SessionRecord } from './types';

/** The small-caps label over each half of the route card. */
const PANE_LABEL = 'text-[0.6875rem] font-semibold tracking-wide text-muted-foreground uppercase';

export function PromotePanel({
  sessions,
  classes,
  canEdit,
}: {
  sessions: SessionRecord[];
  classes: ClassRecord[];
  canEdit: boolean;
}) {
  const router = useRouter();

  const activeIndex = Math.max(
    sessions.findIndex((s) => s.is_active),
    0,
  );

  const [fromSessionId, setFromSessionId] = useState(sessions[activeIndex]?.id ?? '');
  // Sessions are listed newest first, so the following year sits one index earlier.
  const [toSessionId, setToSessionId] = useState(
    sessions[Math.max(activeIndex - 1, 0)]?.id ?? sessions[0]?.id ?? '',
  );

  const fromClasses = useMemo(
    () => classes.filter((c) => c.academic_session_id === fromSessionId),
    [classes, fromSessionId],
  );
  const toClasses = useMemo(
    () => classes.filter((c) => c.academic_session_id === toSessionId),
    [classes, toSessionId],
  );

  /*
   * Both class pickers default to a sensible choice but stay overridable.
   * Deriving the value (rather than seeding state from an effect) keeps the
   * defaults correct when the session changes, with no cascading render.
   */
  const [fromClassOverride, setFromClassOverride] = useState<string | null>(null);
  const [toClassOverride, setToClassOverride] = useState<string | null>(null);

  const fromClassName =
    fromClassOverride && fromClasses.some((c) => c.name === fromClassOverride)
      ? fromClassOverride
      : (fromClasses[0]?.name ?? '');

  // Default the target to the next class up from the source.
  const suggestedToClass = useMemo(() => {
    const index = fromClasses.findIndex((c) => c.name === fromClassName);
    return (toClasses[index + 1] ?? toClasses[index] ?? toClasses[0])?.name ?? '';
  }, [fromClasses, fromClassName, toClasses]);

  const toClassName =
    toClassOverride && toClasses.some((c) => c.name === toClassOverride)
      ? toClassOverride
      : suggestedToClass;

  const [kind, setKind] = useState<PromotionKind>('permanent');
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [pending, startTransition] = useTransition();
  const [oneUp, setOneUp] = useState<SelectableStudent | null>(null);

  const query = useQuery({
    queryKey: ['promotable', fromSessionId, fromClassName],
    enabled: Boolean(fromSessionId && fromClassName),
    queryFn: async () => {
      const result = await loadPromotable({ fromSessionId, fromClassName });
      if (!result.ok) throw new Error(result.error);
      return result.data;
    },
  });

  const students = query.data ?? [];

  const allRows: SelectableStudent[] = students.map((student) => ({
    id: student.id,
    name: student.name,
    meta: [student.admission_no, student.section && `Section ${student.section}`]
      .filter(Boolean)
      .join(' · '),
  }));

  // The search narrows what the bulk button acts on, so the number on the
  // button is always the number of names on screen.
  const rows = allRows.filter((row) => matchesSearch(row, search));

  // A whole class moves up together, so everyone starts ticked — unticking the
  // three who are staying back is the short job, ticking the thirty-seven who
  // are not is the long one.
  const selection = useRowSelection(
    rows.map((row) => row.id),
    `${fromSessionId}|${fromClassName}`,
    { allByDefault: true },
  );

  const sameSession = Boolean(fromSessionId) && fromSessionId === toSessionId;
  const provisional = kind === 'provisional';

  const fromSessionName = sessions.find((s) => s.id === fromSessionId)?.name ?? '';
  const toSessionName = sessions.find((s) => s.id === toSessionId)?.name ?? '';

  function promote(studentIds: string[]) {
    startTransition(async () => {
      const result = await promoteStudents({
        studentIds,
        toSessionId,
        toClassName,
        kind,
        reason: provisional ? reason : undefined,
      });

      if (result.ok) {
        toastResult(
          result,
          `${result.data.promoted} ${result.data.promoted === 1 ? 'student' : 'students'} promoted to ${toClassName}${
            provisional ? ' provisionally' : ''
          }.`,
        );
        setOneUp(null);
        await query.refetch();
        router.refresh();
      } else {
        toastResult(result);
      }
    });
  }

  const blocked = sameSession || !toClassName;

  return (
    <div className="space-y-4">
      {/*
        The year-end shortcut, above the class-by-class route. It reads its two
        years from the route card's session pickers below, so changing the
        years there changes what this promotes — one pair of years on screen,
        not two.
      */}
      {canEdit && (
        <Card className="flex-row flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
            aria-hidden
          >
            <School className="size-4" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-sm font-medium">Promote the whole school at once</p>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Every class in {fromSessionName || 'this year'} moves up one class into{' '}
              {toSessionName || 'next year'}, and students keep their section. You see every class
              and section — and pick where any missing section goes — before anything moves.
            </p>
          </div>
          <SchoolPromotionDialog
            fromSessionId={fromSessionId}
            toSessionId={toSessionId}
            fromSessionName={fromSessionName}
            toSessionName={toSessionName}
            sourceClassNames={fromClasses.map((c) => c.name)}
            disabled={sameSession || !fromSessionId || !toSessionId}
            onPromoted={() => {
              void query.refetch();
              router.refresh();
            }}
          />
        </Card>
      )}

      {/*
        The route card: where children are coming from, where they are going,
        and — along the bottom — the one sentence describing the move that is
        actually queued up. The summary strip is what gets read before the
        button is pressed, so it repeats the class, the year and the terms
        rather than making the eye reassemble them from four dropdowns.
      */}
      <Card className="gap-0 overflow-hidden py-0">
        <div className="grid gap-3 p-4 sm:p-5 lg:grid-cols-[1fr_auto_1fr] lg:items-center">
          <div className="space-y-3 rounded-lg border border-border bg-surface/50 p-4">
            <p className={PANE_LABEL}>Promote from</p>
            <div className="space-y-2">
              <Label htmlFor="from-session" className="text-xs text-muted-foreground">
                Session
              </Label>
              <Select value={fromSessionId} onValueChange={setFromSessionId}>
                <SelectTrigger id="from-session" className="w-full bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sessions.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                      {s.is_active ? ' · Active' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="from-class" className="text-xs text-muted-foreground">
                Class
              </Label>
              <Select value={fromClassName} onValueChange={setFromClassOverride}>
                <SelectTrigger id="from-class" className="w-full bg-card">
                  <SelectValue placeholder="Pick a class" />
                </SelectTrigger>
                <SelectContent>
                  {fromClasses.map((c) => (
                    <SelectItem key={c.id} value={c.name}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-center py-1 lg:py-0">
            <span className="flex size-8 items-center justify-center rounded-full border border-border bg-card text-muted-foreground">
              <ArrowRight className="size-4 rotate-90 lg:rotate-0" aria-hidden />
            </span>
          </div>

          <div className="space-y-3 rounded-lg border border-primary/25 bg-primary-subtle/25 p-4">
            <p className={PANE_LABEL}>Promote into</p>
            <div className="space-y-2">
              <Label htmlFor="to-session" className="text-xs text-muted-foreground">
                Session
              </Label>
              <Select value={toSessionId} onValueChange={setToSessionId}>
                <SelectTrigger id="to-session" className="w-full bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sessions.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                      {s.is_active ? ' · Active' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="to-class" className="text-xs text-muted-foreground">
                Class
              </Label>
              <Select
                value={toClassName}
                onValueChange={setToClassOverride}
                disabled={toClasses.length === 0}
              >
                <SelectTrigger id="to-class" className="w-full bg-card">
                  <SelectValue placeholder="Pick a class" />
                </SelectTrigger>
                <SelectContent>
                  {toClasses.map((c) => (
                    <SelectItem key={c.id} value={c.name}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border bg-surface/60 px-4 py-3 text-sm sm:px-5">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{fromClassName || 'No class'}</span>
            <span className="text-xs text-muted-foreground">{fromSessionName}</span>
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="font-medium">{toClassName || 'No class'}</span>
            <span className="text-xs text-muted-foreground">{toSessionName}</span>
          </span>

          <span className="ml-auto flex flex-wrap items-center gap-2">
            <Badge variant={provisional ? 'warning' : 'success'}>
              {provisional ? 'Provisional' : 'Permanent'}
            </Badge>
            <Badge variant="secondary">
              <Users className="size-3" aria-hidden />
              {allRows.length} eligible
            </Badge>
          </span>
        </div>
      </Card>

      {/* On what terms — two cards rather than two radio dots, because the
          difference between them is a paragraph, not a word. */}
      <Card className="gap-3 py-4">
        <div className="px-4 sm:px-5">
          <p className="text-sm font-medium">On what terms</p>
        </div>

        <div className="space-y-3 px-4 sm:px-5">
          <RadioGroup
            value={kind}
            onValueChange={(value) => setKind(value as PromotionKind)}
            disabled={!canEdit}
            className="grid gap-3 sm:grid-cols-2"
          >
            {/* The card is a `<div>`, not a `<label htmlFor>`, even though it
                reads as one control. Radix renders a RadioGroupItem as a
                `<button>`, a button is a labelable element, and a `<label>`
                that WRAPS one forwards the click back at it — the two re-fire
                at each other until the main thread stops answering, and the
                page looks dead rather than broken. The dot and the heading
                below still select the card: that `<Label htmlFor>` is a
                sibling of the control, not its ancestor, so it forwards
                exactly once. `has-[[data-state=checked]]:` is a CSS relation
                and keeps working on a `<div>` untouched. */}
            <div
              className={cn(
                'flex items-start gap-3 rounded-lg border border-border p-3.5 transition-colors',
                'hover:bg-accent/40',
                'has-[[data-state=checked]]:border-success/40 has-[[data-state=checked]]:bg-success-subtle/40',
              )}
            >
              <RadioGroupItem value="permanent" id="kind-permanent" className="mt-0.5" />
              <div className="min-w-0 space-y-1">
                <Label
                  htmlFor="kind-permanent"
                  className="cursor-pointer gap-1.5 font-medium text-foreground"
                >
                  <CircleCheck className="size-3.5 text-success-strong" aria-hidden />
                  Permanent
                </Label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  The result is final. The child moves up and nothing further is owed.
                </p>
              </div>
            </div>

            <div
              className={cn(
                'flex items-start gap-3 rounded-lg border border-border p-3.5 transition-colors',
                'hover:bg-accent/40',
                'has-[[data-state=checked]]:border-warning/50 has-[[data-state=checked]]:bg-warning-subtle/50',
              )}
            >
              <RadioGroupItem value="provisional" id="kind-provisional" className="mt-0.5" />
              <div className="min-w-0 space-y-1">
                <Label
                  htmlFor="kind-provisional"
                  className="cursor-pointer gap-1.5 font-medium text-foreground"
                >
                  <Clock3 className="size-3.5 text-warning-strong" aria-hidden />
                  Provisional
                </Label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  The child sits in the new class on a condition — a re-evaluation, unpaid dues,
                  short attendance — until the school clears it.
                </p>
              </div>
            </div>
          </RadioGroup>

          {provisional && (
            <div className="space-y-2 rounded-lg border border-warning/30 bg-warning-subtle/30 p-3">
              <Label htmlFor="provisional-reason" className="text-sm">
                On what condition (optional)
              </Label>
              <Textarea
                id="provisional-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={300}
                rows={2}
                placeholder="Pending re-evaluation of Mathematics, and fees outstanding for Term 3…"
                disabled={!canEdit}
                className="bg-card"
              />
              <p className="text-xs text-muted-foreground">
                Recorded against every child in this batch, and shown in the provisional register
                until the condition is cleared. {reason.length}/300
              </p>
            </div>
          )}
        </div>
      </Card>

      {sameSession && (
        <Notice tone="warning">
          The source and target sessions are the same. Promotion moves a child into the{' '}
          <strong>next</strong> academic year — pick that as the target, otherwise there would be
          two rows for one child inside one year.
        </Notice>
      )}

      {query.isPending && fromClassName ? (
        <LoadingState label="Loading students…" />
      ) : query.isError ? (
        <ErrorState
          title="Students could not be loaded"
          description={query.error.message}
          onRetry={() => query.refetch()}
        />
      ) : allRows.length === 0 ? (
        <EmptyState
          icon={UploadCloud}
          title="No students to promote"
          description={
            fromClassName
              ? 'Everyone in this class has already been promoted, or the class is empty.'
              : 'Pick a class to see who can move forward.'
          }
        />
      ) : (
        <>
          <SelectionHeader
            total={rows.length}
            selectedCount={selection.selectedIds.length}
            onToggleAll={selection.toggleAll}
            search={search}
            onSearchChange={setSearch}
            unfilteredTotal={allRows.length}
          >
            {canEdit && (
              <ConfirmDialog
                trigger={
                  <Button disabled={selection.selectedIds.length === 0 || blocked || pending}>
                    {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                    <UploadCloud className="size-4" aria-hidden />
                    Promote {selection.selectedIds.length}
                    {provisional ? ' provisionally' : ''}
                  </Button>
                }
                title={`Promote ${selection.selectedIds.length} students to ${toClassName}?`}
                description={
                  <>
                    A new record is created for each student in the target session and class. Their
                    record in <strong>{fromClassName}</strong> becomes read-only history. Fee
                    category and house carry forward; sections do not, and must be reassigned.
                    {provisional && (
                      <>
                        {' '}
                        Each one is marked <strong>provisional</strong> and appears in the
                        provisional register until cleared.
                      </>
                    )}
                  </>
                }
                confirmLabel="Promote students"
                onConfirm={() => promote(selection.selectedIds)}
              />
            )}
          </SelectionHeader>

          {rows.length === 0 ? (
            <EmptyState
              title="No student matches that search"
              description={`Nobody in ${fromClassName} matches “${search}”.`}
            />
          ) : (
            <SelectionList
              rows={rows}
              isSelected={selection.isSelected}
              onToggle={selection.toggle}
              rowAction={
                canEdit
                  ? (row) => (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={blocked || pending}
                        onClick={() => setOneUp(row)}
                      >
                        Promote
                      </Button>
                    )
                  : undefined
              }
            />
          )}
        </>
      )}

      {/*
        One dialog for the whole list rather than one per row: a confirmation
        hanging off a row unmounts with that row the moment the list refetches,
        which would close over a student who is no longer on screen.
      */}
      <ConfirmDialog
        open={oneUp !== null}
        onOpenChange={(open) => !open && setOneUp(null)}
        title={`Promote ${oneUp?.name ?? ''} to ${toClassName}?`}
        description={
          <>
            Only this student moves. Their record in <strong>{fromClassName}</strong> becomes
            read-only history.
            {provisional && (
              <>
                {' '}
                The promotion is marked <strong>provisional</strong>.
              </>
            )}
          </>
        }
        confirmLabel="Promote student"
        onConfirm={() => promote(oneUp ? [oneUp.id] : [])}
      />
    </div>
  );
}
