'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  ArrowRight,
  Ban,
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Layers,
  Loader2,
  Plus,
} from '@/components/icons';
import { Tickable } from '@/components/shared/board-atoms';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  applyStructureCopy,
  previewStructureCopy,
} from '@/features/exams/copy-structure-actions';
import {
  COPY_MISSING_ACTIONS,
  COPY_MISSING_HINTS,
  COPY_MISSING_LABELS,
  COPY_PRESENT_ACTIONS,
  COPY_PRESENT_HINTS,
  COPY_PRESENT_LABELS,
  type CopyMissingAction,
  type CopyPair,
  type CopyPlan,
  type CopyPresentAction,
  type CopySubjectState,
} from '@/features/exams/copy-structure-schema';
import type { HierarchyNode, HierarchyTree } from '@/features/exams/hierarchy-tree';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * "Copy this assessment's subjects somewhere else."
 *
 * ── Why two screens and not one form ──────────────────────────────────────
 * The two questions are of different kinds. WHERE is a choice a person already
 * knows the answer to before they open this — "and UKG, and Grade 1". WHAT
 * WILL HAPPEN is something only the database knows, and it is routinely not
 * what was expected: UKG is not allocated two of LKG's subjects, and Half
 * Yearly already examines four of them. Putting both on one screen means the
 * second answer changes under the first one as it is being filled in, and the
 * consequence is read last or not at all.
 *
 * So: pick, then look, then copy. The middle screen is the feature.
 *
 * ── Why "not available" is a question and not an error ────────────────────
 * A subject belongs to a CLASS by allocation, and copying across classes is
 * the common case. The first build of this refused the whole run when one
 * class was short of one subject, which is a sentence about a foreign key
 * pretending to be advice. There are only two honest answers — allocate it
 * there, or leave that one out — and both are offered per class, because
 * "create Art for UKG" and "create Art for Grade 5" are different decisions.
 */

const STATE_TONES: Record<CopySubjectState, string> = {
  ready: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  present: 'bg-slate-500/12 text-slate-600 dark:text-slate-300',
  missing: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
};

const STATE_LABELS: Record<CopySubjectState, string> = {
  ready: 'Copies',
  present: 'Already there',
  missing: 'Not in that class',
};

/** Which of the three journeys the person is on — the shape of step one. */
type Shape = 'assessments' | 'classes' | 'both';

const SHAPES: { key: Shape; label: string; hint: string }[] = [
  {
    key: 'assessments',
    label: 'Other assessments',
    hint: 'The same class sits them. Unit Test II is the same paper as Unit Test I.',
  },
  {
    key: 'classes',
    label: 'Other classes',
    hint: 'The same assessment, elsewhere. UKG sits what LKG sits.',
  },
  { key: 'both', label: 'Both', hint: 'Choose assessments and classes, and every combination of the two is included.' },
];

export function CopyStructureDialog({
  node,
  tree,
  open,
  onOpenChange,
}: {
  /** The assessment being copied FROM. Its class is the canvas's open one. */
  node: HierarchyNode;
  tree: HierarchyTree;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState<'where' | 'what'>('where');
  const [shape, setShape] = useState<Shape>('assessments');

  const [examIds, setExamIds] = useState<Set<string>>(new Set());
  /* The source class is ticked from the start, because the commonest journey
     — "the same class, the next assessment" — is otherwise a tick nobody
     understands they have to make. */
  const [classIds, setClassIds] = useState<Set<string>>(() => new Set([tree.classId]));

  const [plan, setPlan] = useState<CopyPlan | null>(null);
  const [checking, startChecking] = useTransition();
  const [copying, startCopying] = useTransition();

  const [whenMissing, setWhenMissing] = useState<CopyMissingAction>('skip');
  const [whenPresent, setWhenPresent] = useState<CopyPresentAction>('keep');
  const [includeColumns, setIncludeColumns] = useState(true);
  /** `classId:subjectId` → this gap's own answer, where it differs. */
  const [overrides, setOverrides] = useState<Record<string, CopyMissingAction>>({});

  const source: CopyPair = { examId: node.id, classId: tree.classId };

  /** Assessments of the whole year, under their terms, minus the groups. */
  const byTerm = useMemo(() => {
    const termName = new Map(tree.terms.filter((t) => !t.isGroup).map((t) => [t.id, t.name]));
    const buckets = new Map<string, { termId: string; termName: string; rows: typeof tree.everyAssessment }>();
    for (const row of tree.everyAssessment) {
      if (!termName.has(row.termId)) continue;
      const bucket = buckets.get(row.termId) ?? {
        termId: row.termId,
        termName: termName.get(row.termId) ?? 'Term',
        rows: [],
      };
      bucket.rows = [...bucket.rows, row];
      buckets.set(row.termId, bucket);
    }
    /* In the terms' own order, not the map's insertion order — a school reads
       the year as Term I then Term II however the rows happened to arrive. */
    return tree.terms
      .filter((t) => !t.isGroup)
      .map((t) => buckets.get(t.id))
      .filter((bucket): bucket is NonNullable<typeof bucket> => Boolean(bucket));
  }, [tree]);

  /**
   * The cross product, minus the source itself.
   *
   * `assessments` holds the class still — copying Unit Test I's LKG structure
   * onto Unit Test II means onto Unit Test II's LKG, not onto every class of
   * it — and `classes` holds the assessment. "Both" is the only shape that
   * genuinely multiplies, which is why it is the one that can reach the cap.
   */
  const targets: CopyPair[] = useMemo(() => {
    const exams = shape === 'classes' ? [node.id] : [...examIds];
    const klasses = shape === 'assessments' ? [tree.classId] : [...classIds];
    const pairs: CopyPair[] = [];
    for (const examId of exams) {
      for (const classId of klasses) {
        if (examId === node.id && classId === tree.classId) continue;
        pairs.push({ examId, classId });
      }
    }
    return pairs;
  }, [shape, examIds, classIds, node.id, tree.classId]);

  const gapKey = (classId: string, subjectId: string) => `${classId}:${subjectId}`;

  const gapAnswer = (classId: string, subjectId: string): CopyMissingAction =>
    overrides[gapKey(classId, subjectId)] ?? whenMissing;

  function check() {
    startChecking(async () => {
      const result = await previewStructureCopy({ source, targets });
      if (!toastResult(result)) return;
      if (result.ok) {
        setPlan(result.data);
        setStep('what');
      }
    });
  }

  function copy() {
    startCopying(async () => {
      const result = await applyStructureCopy({
        source,
        targets,
        whenMissing,
        whenPresent,
        includeColumns,
        overrides: Object.entries(overrides).map(([key, action]) => {
          const [classId, subjectId] = key.split(':');
          return { classId, subjectId, action };
        }),
      });

      if (!result.ok) {
        toastResult(result);
        return;
      }

      const o = result.data;
      /* The summary counts in the units a person asked in, and names what did
         NOT happen. A flat "copied" over three skipped subjects is how
         somebody comes to believe UKG sits a paper it has never been given. */
      const said = [
        o.added > 0 ? `${o.added} subject${o.added === 1 ? '' : 's'} copied` : null,
        o.updated > 0 ? `${o.updated} brought into line` : null,
        o.allocated > 0
          ? `${o.allocated} subject${o.allocated === 1 ? '' : 's'} newly allocated`
          : null,
        o.columns > 0 ? `${o.columns} component${o.columns === 1 ? '' : 's'}` : null,
        o.kept > 0 ? `${o.kept} left as ${o.kept === 1 ? 'it was' : 'they were'}` : null,
        o.skipped > 0 ? `${o.skipped} skipped` : null,
      ].filter(Boolean);

      toastResult(
        result,
        said.length === 0
          ? 'Nothing needed copying — every target already matches.'
          : `${said.join(', ')}.${o.refused.length > 0 ? ` ${o.refused.length} target${o.refused.length === 1 ? '' : 's'} could not be written to: ${o.refused.slice(0, 3).join('; ')}${o.refused.length > 3 ? '…' : ''}` : ''}`,
      );

      onOpenChange(false);
      router.refresh();
    });
  }

  const writable = plan?.targets.filter((target) => !target.blocked) ?? [];
  const blocked = plan?.targets.filter((target) => target.blocked) ?? [];
  const creating = (plan?.gaps ?? []).filter(
    (gap) => gapAnswer(gap.classId, gap.subjectId) === 'create',
  );
  const skipping = (plan?.gaps ?? []).length - creating.length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader icon={Copy} className="px-5 py-4">
          <DialogTitle>Copy this structure</DialogTitle>
          <DialogDescription>
            Everything{' '}
            <span className="font-medium text-foreground">{node.name}</span> examines{' '}
            <span className="font-medium text-foreground">{tree.className}</span> on — the
            subjects, what each is out of, how it is keyed, and the components inside it.
          </DialogDescription>
        </DialogHeader>

        {/* The two screens, as a rail. It is a sequence and the second one is
            computed from the first, so neither is reachable out of order. */}
        <div className="flex items-center gap-2 border-b border-border bg-surface/40 px-5 py-2 text-xs">
          <StepChip n={1} label="Where to" here={step === 'where'} done={step === 'what'} />
          <span className="h-px w-5 bg-border" aria-hidden />
          <StepChip n={2} label="What will happen" here={step === 'what'} done={false} />
          <span className="ml-auto text-muted-foreground">
            {targets.length === 0
              ? 'Nothing picked yet'
              : `${targets.length} place${targets.length === 1 ? '' : 's'}`}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {step === 'where' ? (
            <WhereStep
              shape={shape}
              onShape={(next) => {
                setShape(next);
                /* Switching shape without resetting left ticks on a list that
                   is no longer shown, so the count said eight and the screen
                   showed two. The journey decides what counts. */
                setExamIds(new Set());
                setClassIds(new Set([tree.classId]));
              }}
              node={node}
              tree={tree}
              byTerm={byTerm}
              examIds={examIds}
              classIds={classIds}
              onExam={(id) => setExamIds((was) => toggled(was, id))}
              onClass={(id) => setClassIds((was) => toggled(was, id))}
              onEveryExam={(ids, on) => setExamIds((was) => bulk(was, ids, on))}
              onEveryClass={(ids, on) => setClassIds((was) => bulk(was, ids, on))}
            />
          ) : plan ? (
            <WhatStep
              plan={plan}
              writable={writable}
              blocked={blocked}
              includeColumns={includeColumns}
              onIncludeColumns={setIncludeColumns}
              whenMissing={whenMissing}
              onWhenMissing={(next) => {
                setWhenMissing(next);
                /* A blanket answer replaces every per-class one. Keeping them
                   meant tapping "Create them all" and watching three classes
                   stay on Skip with nothing saying why. */
                setOverrides({});
              }}
              whenPresent={whenPresent}
              onWhenPresent={setWhenPresent}
              gapAnswer={gapAnswer}
              onGap={(classId, subjectId, action) =>
                setOverrides((was) => ({ ...was, [gapKey(classId, subjectId)]: action }))
              }
            />
          ) : null}
        </div>

        <DialogFooter className="flex-row items-center gap-2 border-t border-border bg-surface/40 px-5 py-3">
          {step === 'what' && (
            <Button variant="ghost" size="sm" onClick={() => setStep('where')} disabled={copying}>
              Back
            </Button>
          )}

          <span className="mr-auto text-xs text-muted-foreground">
            {step === 'where'
              ? targets.length > 60
                ? 'That is more than sixty places — untick a few.'
                : 'Nothing is written until you have seen what it does.'
              : writable.length === 0
                ? 'Nothing can be written to any of these.'
                : `${creating.length > 0 ? `${creating.length} subject${creating.length === 1 ? '' : 's'} will be allocated, ` : ''}${skipping > 0 ? `${skipping} skipped, ` : ''}${writable.length} place${writable.length === 1 ? '' : 's'} will be written to.`}
          </span>

          {step === 'where' ? (
            <Button
              size="sm"
              onClick={check}
              disabled={targets.length === 0 || targets.length > 60 || checking}
            >
              {checking ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <ArrowRight className="size-4" aria-hidden />
              )}
              See what it does
            </Button>
          ) : (
            <Button size="sm" onClick={copy} disabled={writable.length === 0 || copying}>
              {copying ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Copy className="size-4" aria-hidden />
              )}
              Copy to {writable.length} {writable.length === 1 ? 'place' : 'places'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Step one — where to                                                        */
/* -------------------------------------------------------------------------- */

function WhereStep({
  shape,
  onShape,
  node,
  tree,
  byTerm,
  examIds,
  classIds,
  onExam,
  onClass,
  onEveryExam,
  onEveryClass,
}: {
  shape: Shape;
  onShape: (shape: Shape) => void;
  node: HierarchyNode;
  tree: HierarchyTree;
  byTerm: { termId: string; termName: string; rows: HierarchyTree['everyAssessment'] }[];
  examIds: Set<string>;
  classIds: Set<string>;
  onExam: (id: string) => void;
  onClass: (id: string) => void;
  onEveryExam: (ids: string[], on: boolean) => void;
  onEveryClass: (ids: string[], on: boolean) => void;
}) {
  const showExams = shape !== 'classes';
  const showClasses = shape !== 'assessments';

  /**
   * The source assessment's own stage, which decides whether HALF of this
   * dialog can work at all.
   *
   * "Other classes" means the same assessment examining somebody else, so the
   * target is this assessment — and 0327 freezes a locked or published one.
   * The check would report it honestly, as three refusals and "Copy to 0
   * places", which is the right answer arriving a click too late: the person
   * has already picked their classes by then. Said here instead.
   */
  const frozen =
    node.detail.status === 'locked' || node.detail.status === 'published'
      ? node.detail.status
      : null;

  return (
    <div className="space-y-5">
      {frozen && shape !== 'assessments' && (
        <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-xs">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            <span className="font-medium text-warning-strong">
              {node.name} is {frozen}, so nothing can be written into it
            </span>{' '}
            — including for another class. Copying it ONTO other assessments still works,
            because that writes to them and not to this one. To give another class this
            same assessment, re-open it for marks first.
          </span>
        </p>
      )}

      <fieldset>
        <legend className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          Copy it to
        </legend>
        <div className="grid gap-2 sm:grid-cols-3 2xl:grid-fill-3">
          {SHAPES.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => onShape(option.key)}
              aria-pressed={shape === option.key}
              className={cn(
                'rounded-lg border p-3 text-left transition-colors',
                shape === option.key
                  ? 'border-primary bg-primary/[0.06]'
                  : 'border-border hover:border-primary/40 hover:bg-accent/30',
              )}
            >
              <span className="block text-sm font-medium">{option.label}</span>
              <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                {option.hint}
              </span>
            </button>
          ))}
        </div>
      </fieldset>

      {showExams && (
        <PickGroup
          title="Assessments"
          note={
            shape === 'both'
              ? 'Every assessment of the year, under its term.'
              : `Each one gets ${tree.className}’s structure from ${node.name}.`
          }
          onAll={(on) =>
            onEveryExam(
              byTerm.flatMap((bucket) =>
                bucket.rows.filter((row) => row.id !== node.id).map((row) => row.id),
              ),
              on,
            )
          }
        >
          {byTerm.map((bucket) => (
            <div key={bucket.termId} className="space-y-1">
              <p className="px-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                {bucket.termName}
              </p>
              <div className="grid gap-1 sm:grid-cols-2">
                {bucket.rows.map((row) => {
                  const isSource = row.id === node.id;
                  const frozen = row.status === 'locked' || row.status === 'published';
                  return (
                    <Tickable
                      key={row.id}
                      on={examIds.has(row.id)}
                      disabled={isSource}
                      title={
                        isSource
                          ? 'This is the one being copied from.'
                          : frozen
                            ? `This assessment is ${row.status} — its setup is frozen, and the check will say so.`
                            : undefined
                      }
                      onToggle={() => onExam(row.id)}
                      className="items-center rounded-lg border border-border px-2.5 py-2"
                    >
                      <span className="min-w-0 flex-1 truncate text-left">{row.name}</span>
                      {isSource ? (
                        <Flag tone="slate">this one</Flag>
                      ) : frozen ? (
                        <Flag tone="amber">{row.status}</Flag>
                      ) : row.code ? (
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          {row.code}
                        </span>
                      ) : null}
                    </Tickable>
                  );
                })}
              </div>
            </div>
          ))}
        </PickGroup>
      )}

      {showClasses && (
        <PickGroup
          title="Classes"
          note={
            shape === 'both'
              ? 'Each class is paired with each assessment above.'
              : `Each one is examined the way ${tree.className} is in ${node.name}.`
          }
          onAll={(on) =>
            onEveryClass(
              tree.classes.filter((row) => row.id !== tree.classId).map((row) => row.id),
              on,
            )
          }
        >
          <div className="grid gap-1 sm:grid-cols-3 2xl:grid-fill-3">
            {tree.classes.map((row) => {
              const isSource = row.id === tree.classId;
              return (
                <Tickable
                  key={row.id}
                  on={classIds.has(row.id)}
                  disabled={isSource}
                  title={isSource ? 'This is the class being copied from.' : undefined}
                  onToggle={() => onClass(row.id)}
                  className="items-center rounded-lg border border-border px-2.5 py-2"
                >
                  <span className="min-w-0 flex-1 truncate text-left">{row.name}</span>
                  {isSource && <Flag tone="slate">from</Flag>}
                </Tickable>
              );
            })}
          </div>
        </PickGroup>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Step two — what will happen                                                */
/* -------------------------------------------------------------------------- */

function WhatStep({
  plan,
  writable,
  blocked,
  includeColumns,
  onIncludeColumns,
  whenMissing,
  onWhenMissing,
  whenPresent,
  onWhenPresent,
  gapAnswer,
  onGap,
}: {
  plan: CopyPlan;
  writable: CopyPlan['targets'];
  blocked: CopyPlan['targets'];
  includeColumns: boolean;
  onIncludeColumns: (on: boolean) => void;
  whenMissing: CopyMissingAction;
  onWhenMissing: (action: CopyMissingAction) => void;
  whenPresent: CopyPresentAction;
  onWhenPresent: (action: CopyPresentAction) => void;
  gapAnswer: (classId: string, subjectId: string) => CopyMissingAction;
  onGap: (classId: string, subjectId: string, action: CopyMissingAction) => void;
}) {
  const anyPresent = writable.some((target) =>
    Object.values(target.states).some((state) => state === 'present'),
  );
  const columnTotal = plan.subjects.reduce((sum, subject) => sum + subject.columns, 0);

  /** The gaps, one block per class — the question is about the class. */
  const gapsByClass = useMemo(() => {
    const grouped = new Map<string, { className: string; rows: CopyPlan['gaps'] }>();
    for (const gap of plan.gaps) {
      const bucket = grouped.get(gap.classId) ?? { className: gap.className, rows: [] };
      bucket.rows = [...bucket.rows, gap];
      grouped.set(gap.classId, bucket);
    }
    return [...grouped.entries()].map(([classId, bucket]) => ({ classId, ...bucket }));
  }, [plan.gaps]);

  return (
    <div className="space-y-5">
      {/* ---------------------------------------------- What is travelling */}
      <section>
        <h3 className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          What travels — {plan.subjects.length}{' '}
          {plan.subjects.length === 1 ? 'subject' : 'subjects'}
          {columnTotal > 0 && includeColumns
            ? `, ${columnTotal} component${columnTotal === 1 ? '' : 's'}`
            : ''}
        </h3>

        <div className="overflow-hidden rounded-lg border border-border">
          <div className="flex flex-wrap gap-1.5 bg-surface/50 p-2.5">
            {plan.subjects.map((subject) => (
              <span
                key={subject.mapId}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-xs"
                title={`${subject.entryMode === 'marks' ? 'Keyed as marks' : 'Keyed as a grade'}${subject.columns > 0 ? ` · ${subject.columns} component${subject.columns === 1 ? '' : 's'}` : ''}`}
              >
                <span className="font-medium">{subject.name}</span>
                {subject.maxMarks != null && (
                  <span className="tabular-nums text-muted-foreground">
                    {subject.maxMarks}
                  </span>
                )}
                {subject.columns > 0 && includeColumns && (
                  <span className="rounded bg-amber-500/15 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                    +{subject.columns}
                  </span>
                )}
              </span>
            ))}
          </div>

          {columnTotal > 0 && (
            <div className="border-t border-border p-2.5">
              <Tickable
                on={includeColumns}
                onToggle={() => onIncludeColumns(!includeColumns)}
                className="items-start"
              >
                <span className="min-w-0 text-left">
                  <span className="block text-sm">Carry the components across too</span>
                  <span className="block text-xs text-muted-foreground">
                    Written, Oral, Project — and any statements under them. Off, only the
                    subjects and their marks travel.
                  </span>
                </span>
              </Tickable>
            </div>
          )}
        </div>
      </section>

      {/* ------------------------------------------- Subjects with nowhere */}
      {plan.gaps.length > 0 && (
        <section>
          <h3 className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.08em] text-amber-700 uppercase dark:text-amber-300">
            <CircleAlert className="size-3.5" aria-hidden />
            Not available where it is going — {plan.gaps.length}
          </h3>
          <p className="mb-2 text-xs text-muted-foreground">
            A subject is something a class is allocated. These classes are not, so there is
            nothing for the copy to hang on — allocate it there, or leave it out.
          </p>

          <div className="mb-2 grid gap-2 sm:grid-cols-2">
            {COPY_MISSING_ACTIONS.map((action) => (
              <button
                key={action}
                type="button"
                onClick={() => onWhenMissing(action)}
                aria-pressed={whenMissing === action}
                aria-label={`${action === 'create' ? 'Create' : 'Skip'} every missing subject`}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors',
                  whenMissing === action
                    ? 'border-amber-500 bg-amber-500/[0.07]'
                    : 'border-border hover:border-amber-400/60',
                )}
              >
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  {action === 'create' ? (
                    <Plus className="size-3.5" aria-hidden />
                  ) : (
                    <Ban className="size-3.5" aria-hidden />
                  )}
                  {COPY_MISSING_LABELS[action]}
                  <span className="ml-auto text-[10px] font-normal text-muted-foreground">
                    all {plan.gaps.length}
                  </span>
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                  {COPY_MISSING_HINTS[action]}
                </span>
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {gapsByClass.map((bucket) => (
              <div
                key={bucket.classId}
                className="overflow-hidden rounded-lg border border-amber-500/30"
              >
                <p className="flex items-center gap-1.5 bg-amber-500/[0.07] px-2.5 py-1.5 text-xs font-medium">
                  <Layers className="size-3.5 shrink-0 text-amber-600" aria-hidden />
                  {bucket.className}
                  <span className="text-muted-foreground">
                    does not take {bucket.rows.length}{' '}
                    {bucket.rows.length === 1 ? 'of these subjects' : 'of these subjects'}
                  </span>
                </p>
                <ul className="divide-y divide-border">
                  {bucket.rows.map((gap) => {
                    const answer = gapAnswer(gap.classId, gap.subjectId);
                    return (
                      <li
                        key={gap.subjectId}
                        className="flex items-center gap-2 bg-card px-2.5 py-1.5 text-sm"
                      >
                        <span className="min-w-0 flex-1 truncate">{gap.subjectName}</span>
                        <span className="flex shrink-0 overflow-hidden rounded-md border border-border text-xs">
                          {COPY_MISSING_ACTIONS.map((action) => (
                            <button
                              key={action}
                              type="button"
                              onClick={() => onGap(gap.classId, gap.subjectId, action)}
                              aria-pressed={answer === action}
                              /* The visible word is "Create it", which on its
                                 own is a row of identical buttons to anybody
                                 not reading the line it sits on. */
                              aria-label={`${COPY_MISSING_LABELS[action]} — ${gap.subjectName} in ${gap.className}`}
                              className={cn(
                                'px-2.5 py-1 transition-colors',
                                answer === action
                                  ? action === 'create'
                                    ? 'bg-emerald-500 font-medium text-white'
                                    : 'bg-muted-foreground/70 font-medium text-background'
                                  : 'text-muted-foreground hover:bg-accent/50',
                              )}
                            >
                              {COPY_MISSING_LABELS[action]}
                            </button>
                          ))}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* -------------------------------------- Subjects already over there */}
      {anyPresent && (
        <section>
          <h3 className="mb-1 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
            Already examined there
          </h3>
          <div className="grid gap-2 sm:grid-cols-2">
            {COPY_PRESENT_ACTIONS.map((action) => (
              <button
                key={action}
                type="button"
                onClick={() => onWhenPresent(action)}
                aria-pressed={whenPresent === action}
                className={cn(
                  'rounded-lg border p-2.5 text-left transition-colors',
                  whenPresent === action
                    ? 'border-primary bg-primary/[0.06]'
                    : 'border-border hover:border-primary/40',
                )}
              >
                <span className="block text-sm font-medium">
                  {COPY_PRESENT_LABELS[action]}
                </span>
                <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                  {COPY_PRESENT_HINTS[action]}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* ----------------------------------------------- Target by target */}
      <section>
        <h3 className="mb-2 text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          Where it lands
        </h3>

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[520px] text-sm">
            <thead>
              <tr className="border-b border-border bg-surface/60 text-left">
                <th className="px-3 py-2 font-medium">Assessment</th>
                <th className="px-3 py-2 font-medium">Class</th>
                <th className="px-3 py-2 text-right font-medium">What happens</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {plan.targets.map((target) => {
                const counts = { ready: 0, present: 0, missing: 0 };
                for (const subject of plan.subjects) {
                  counts[target.states[subject.subjectId] ?? 'ready'] += 1;
                }
                const creatingHere = plan.gaps.filter(
                  (gap) =>
                    gap.classId === target.classId &&
                    gapAnswer(gap.classId, gap.subjectId) === 'create',
                ).length;

                return (
                  <tr key={`${target.examId}:${target.classId}`} className="bg-card">
                    <td className="px-3 py-2">
                      <span className="block truncate font-medium">{target.examName}</span>
                      {target.termName && (
                        <span className="block text-xs text-muted-foreground">
                          {target.termName}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2">{target.className}</td>
                    <td className="px-3 py-2">
                      {target.blocked ? (
                        <span className="flex items-center justify-end gap-1.5 text-xs text-destructive">
                          <Ban className="size-3.5 shrink-0" aria-hidden />
                          {target.blocked}
                        </span>
                      ) : (
                        <span className="flex flex-wrap items-center justify-end gap-1">
                          <Pill tone="ready">
                            {counts.ready + (whenPresent === 'update' ? counts.present : 0) + creatingHere}{' '}
                            written
                          </Pill>
                          {whenPresent === 'keep' && counts.present > 0 && (
                            <Pill tone="present">{counts.present} kept</Pill>
                          )}
                          {counts.missing - creatingHere > 0 && (
                            <Pill tone="missing">{counts.missing - creatingHere} skipped</Pill>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {blocked.length > 0 && (
          <p className="mt-2 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-2.5 text-xs">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-strong" aria-hidden />
            <span>
              {blocked.length === 1 ? 'One target is' : `${blocked.length} targets are`} frozen
              and will be passed over. Re-open{' '}
              {blocked.length === 1 ? 'it' : 'them'} for marks first if the structure really
              has to change — everything already printed was drawn from what is there now.
            </span>
          </p>
        )}

        {writable.length > 0 && plan.gaps.length === 0 && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
            <CircleCheck className="size-3.5 shrink-0" aria-hidden />
            Every class already takes every one of these subjects, so nothing has to be
            created.
          </p>
        )}
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small pieces                                                               */
/* -------------------------------------------------------------------------- */

function StepChip({
  n,
  label,
  here,
  done,
}: {
  n: number;
  label: string;
  here: boolean;
  done: boolean;
}) {
  return (
    <span className={cn('flex items-center gap-1.5', here ? 'text-foreground' : 'text-muted-foreground')}>
      <span
        className={cn(
          'flex size-4.5 items-center justify-center rounded-full text-[10px] font-semibold',
          here
            ? 'bg-primary text-primary-foreground'
            : done
              ? 'bg-success/15 text-success-strong'
              : 'bg-muted',
        )}
        aria-hidden
      >
        {done ? <Check className="size-2.5" /> : n}
      </span>
      <span className={cn(here && 'font-medium')}>{label}</span>
    </span>
  );
}

function PickGroup({
  title,
  note,
  onAll,
  children,
}: {
  title: string;
  note: string;
  onAll: (on: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="flex w-full items-baseline gap-2">
        <span className="text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
          {title}
        </span>
        <span className="text-xs text-muted-foreground">{note}</span>
        <span className="ml-auto flex gap-1">
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => onAll(true)}>
            All
          </Button>
          <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => onAll(false)}>
            None
          </Button>
        </span>
      </legend>
      <div className="space-y-2">{children}</div>
    </fieldset>
  );
}

function Flag({ tone, children }: { tone: 'slate' | 'amber'; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded px-1.5 py-px text-[10px] font-semibold uppercase',
        tone === 'amber'
          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
          : 'bg-slate-500/12 text-slate-600 dark:text-slate-300',
      )}
    >
      {children}
    </span>
  );
}

function Pill({ tone, children }: { tone: CopySubjectState; children: React.ReactNode }) {
  return (
    <span
      className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', STATE_TONES[tone])}
      title={STATE_LABELS[tone]}
    >
      {children}
    </span>
  );
}

function toggled(set: Set<string>, id: string): Set<string> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

function bulk(set: Set<string>, ids: string[], on: boolean): Set<string> {
  const next = new Set(set);
  for (const id of ids) {
    if (on) next.add(id);
    else next.delete(id);
  }
  return next;
}
