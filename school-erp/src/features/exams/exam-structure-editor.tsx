'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { ArrowRight, Check, Columns2, Loader2, Lock, Plus, Save, X } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AddSubjectDialog } from '@/features/exams/add-subject-dialog';
import { saveExamStructure } from '@/features/exams/edit-actions';
import type { ExamEntryMode } from '@/features/exams/masters-schema';
import {
  classTotal,
  columnMax,
  draftFor,
  draftProblems,
  eachColumn,
  newKey,
  type Allocation,
  type DraftColumn,
  type DraftDefaults,
  type DraftSubject,
} from '@/features/exams/wizard-draft';
import { WizardStructureTable } from '@/features/exams/wizard-structure-table';
import { WizardSubjectBoard } from '@/features/exams/wizard-subject-board';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import { PreviousPageLabel } from '@/components/layout/nav-trail';
import { PreviousPageLink } from '@/components/layout/previous-page-link';

/**
 * Editing an assessment that already exists.
 *
 * The same table the wizard uses, loaded from what is stored and saved as a
 * diff. Two things make it different from the wizard, and both come from the
 * same fact: a teacher may already have keyed marks.
 *
 *   1. Every row carries the database id it came from, so a save UPDATES it
 *      rather than replacing it — an update keeps the marks hanging off it.
 *   2. A row with marks against it cannot be removed, and the screen does not
 *      offer to. 0327 makes the database refuse; this makes the refusal
 *      visible before somebody tries.
 */

/**
 * One column on the wire.
 *
 * Written out rather than inferred because the bug it prevents is exactly a
 * field going missing at one level: the payload builder used to list the eight
 * column fields by hand, and when columns gained `parts` the list did not — so
 * a school could split a column, watch the screen add it up correctly, press
 * Save, and get the top level stored with the split silently dropped.
 */
interface PostedColumn {
  activityId: string;
  name: string;
  maxMarks: string;
  minPassMarks: string;
  convertsTo: string;
  entryMode: ExamEntryMode;
  gradeScaleId: string;
  calcIncluded: boolean;
  parts: PostedColumn[];
}

/** A column as it arrived from the database, plus what the screen needs. */
export interface StoredColumn {
  activityId: string;
  name: string;
  maxMarks: string;
  minPassMarks: string;
  convertsTo: string;
  entryMode: ExamEntryMode;
  gradeScaleId: string;
  calcIncluded: boolean;
  markCount: number;
  /**
   * The components this column is split into — 0194's `parent_id`, read as a
   * tree.
   *
   * The loader used to hand every activity over flat, which had two costs. The
   * screen could not show a school its own split; and the save, which deletes
   * any stored activity the screen does not send back, treated a component it
   * had never been given as removed. A subject split in the older setup screen
   * lost its components the next time anybody pressed Save here.
   */
  children: StoredColumn[];
}

export interface StoredSubject {
  mapId: string;
  allocationId: string;
  countsToTotal: boolean;
  entryMode: ExamEntryMode;
  gradeScaleId: string;
  passMarks: string;
  markCount: number;
  columns: StoredColumn[];
}

/**
 * The draft, plus the identity and mark counts the wizard's shape has no room
 * for. Kept beside the draft rather than inside it so `wizard-draft.ts` stays
 * the pure create-side model that the wizard, its arithmetic and its validation
 * all share.
 */
interface Identity {
  mapId: string | null;
  markCount: number;
  /** Keyed by the draft column's client key. */
  columns: Record<string, { activityId: string | null; markCount: number }>;
}

export function ExamStructureEditor({
  examId,
  classes,
  currentClassId,
  allocations,
  existing,
  scales,
  canEdit,
  canAddSubjects,
  sections = [],
  defaults,
  classHref,
  backHref,
  builtPerClass = {},
}: {
  examId: string;
  classes: { id: string; name: string }[];
  currentClassId: string;
  /** How many subjects each class already carries on this assessment. */
  builtPerClass?: Record<string, number>;
  allocations: Allocation[];
  existing: StoredSubject[];
  scales: { id: string; name: string }[];
  canEdit: boolean;
  canAddSubjects: boolean;
  /**
   * The sections of the class being edited, for the add-subject dialog.
   *
   * Empty is a real answer — plenty of classes are not sectioned — so the
   * dialog says so rather than showing a picker with nothing in it.
   */
  sections?: { id: string; name: string }[];
  /**
   * What a subject added here starts as — the assessment's own answer (0341).
   *
   * Without it every subject added after the assessment was created began on
   * `marks` and the school default scale, regardless of what the school said
   * when they named it. A school setting up a graded Annual then re-picked
   * "grade, Primary scale" once per subject, on a screen that already knew.
   */
  defaults?: DraftDefaults;
  /**
   * Where a class chip goes — a URL with `:classId` in it.
   *
   * There is one route now — step 1 of `/exams/<id>/build`; `/exams/<id>/edit`
   * redirects to it. The prop stays because the component still should not know
   * its own address: it was a hard-coded `/edit` link that threw anybody
   * setting an assessment up onto the other screen in the first place, and a
   * component that names a route is one move away from doing it again.
   *
   * A template and not a function: this is a client component rendered from a
   * server one, and a function prop crosses that boundary as "Functions cannot
   * be passed directly to Client Components" — which arrives as a blank page,
   * not as a type error.
   */
  classHref?: string;
  /** Where "Back to the assessment" goes, for the same reason. */
  backHref?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  /**
   * A subject added from this screen, before the server list catches up.
   *
   * `allocations` is a prop of a server render, so a subject created here is
   * invisible until the route re-renders — and the board would show the picker
   * closing on nothing. Held beside the prop rather than replacing it: once the
   * refresh lands, the server's copy carries the same id and the local one is
   * filtered out, so there is never a moment with two of it and never a stale
   * row left behind.
   */
  const [justAdded, setJustAdded] = useState<Allocation[]>([]);
  const [addingNew, setAddingNew] = useState(false);

  /** The class being edited, by name — the dialog says which class it adds to. */
  const className =
    classes.find((row) => row.id === currentClassId)?.name ?? 'this class';

  const pool = useMemo(() => {
    const known = new Set(allocations.map((allocation) => allocation.id));
    return [...allocations, ...justAdded.filter((allocation) => !known.has(allocation.id))];
  }, [allocations, justAdded]);

  const allocationById = useMemo(
    () => new Map(pool.map((allocation) => [allocation.id, allocation])),
    [pool],
  );

  /** The stored assessment, as the table's own draft shape. */
  const initial = useMemo(() => {
    const subjects: DraftSubject[] = [];
    const identity: Record<string, Identity> = {};

    for (const stored of existing) {
      const columnIdentity: Identity['columns'] = {};

      /* Depth-first, so a component's key exists in `identity` for the same
         reason its parent's does — the save needs the id of every level. */
      const toDraft = (rows: StoredColumn[]): DraftColumn[] =>
        rows.map((column) => {
          const key = newKey();
          columnIdentity[key] = { activityId: column.activityId, markCount: column.markCount };
          return {
            key,
            name: column.name,
            maxMarks: column.maxMarks,
            minPassMarks: column.minPassMarks,
            convertsTo: column.convertsTo,
            entryMode: column.entryMode,
            gradeScaleId: column.gradeScaleId,
            calcIncluded: column.calcIncluded,
            parts: toDraft(column.children),
          };
        });

      const columns = toDraft(stored.columns);

      subjects.push({
        allocationId: stored.allocationId,
        countsToTotal: stored.countsToTotal,
        entryMode: stored.entryMode,
        gradeScaleId: stored.gradeScaleId,
        passMarks: stored.passMarks,
        columns,
      });

      identity[stored.allocationId] = {
        mapId: stored.mapId,
        markCount: stored.markCount,
        columns: columnIdentity,
      };
    }

    return { subjects, identity };
  }, [existing]);

  const [subjects, setSubjects] = useState<DraftSubject[]>(initial.subjects);
  const [identity, setIdentity] = useState<Record<string, Identity>>(initial.identity);
  const [adding, setAdding] = useState(false);

  const nameOf = (allocationId: string) =>
    allocationById.get(allocationId)?.name ?? 'That subject';

  // `nameOf` is derived from `allocationById`, which is the real dependency —
  // listing the closure itself would rebuild this on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const problems = useMemo(() => draftProblems(subjects, nameOf), [subjects, allocationById]);
  const flagged = useMemo(
    () => new Set(problems.map((problem) => problem.allocationId)),
    [problems],
  );

  /**
   * Whether the screen differs from what is stored — with the client keys left
   * out of the comparison.
   *
   * `newKey()` mints a fresh key every time `initial` is rebuilt, which happens
   * on the `router.refresh()` that follows a successful save. The keys in state
   * are the ones minted before it, so a plain stringify compared `c17` against
   * `c31` and reported a difference on a screen that had just been saved: the
   * save bar read "Unsaved changes" for a save that had landed, and the honest
   * reading of that is to press Save again.
   *
   * The key is a React identity and nothing else — it is never sent and never
   * stored — so it is exactly the field that must not count as a change.
   */
  const shapeOf = (rows: DraftSubject[]) =>
    JSON.stringify(rows, (field, value) => (field === 'key' ? undefined : value));

  const dirty = useMemo(
    () => shapeOf(subjects) !== shapeOf(initial.subjects),
    [subjects, initial.subjects],
  );

  /** Everything this class takes that is not already in the assessment. */
  const available = useMemo(() => {
    const inExam = new Set(subjects.map((subject) => subject.allocationId));
    return pool.filter((allocation) => !inExam.has(allocation.id));
  }, [pool, subjects]);

  /**
   * A subject a teacher has keyed into cannot be dropped from the assessment.
   * The table's own Remove is not offered for it — see the note at the top.
   */
  const lockedSubjects = useMemo(
    () =>
      new Set(
        subjects
          .filter((subject) => (identity[subject.allocationId]?.markCount ?? 0) > 0)
          .map((subject) => subject.allocationId),
      ),
    [subjects, identity],
  );

  const markedColumnKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const subject of subjects) {
      const entry = identity[subject.allocationId];
      if (!entry) continue;
      /* Every level. A component is where the marks actually live once a
         column is split — 0194 refuses a mark on a parent that has any — so
         checking only the top level guarded the one row that cannot be marked
         and left the ones that can unguarded. */
      eachColumn(subject.columns, (column) => {
        if ((entry.columns[column.key]?.markCount ?? 0) > 0) keys.add(column.key);
      });
    }
    return keys;
  }, [subjects, identity]);

  /**
   * The board's answer: which subjects, in which order.
   *
   * Subjects already in the assessment are KEPT as they are — every maximum,
   * conversion and pass mark somebody has typed survives a reorder, and so does
   * the identity that makes the save an update rather than an insert. Only the
   * position changes. Re-deriving them from the allocation would silently reset
   * a whole class's marks setup because one subject was dragged up a row.
   *
   * A locked subject cannot be dropped: 0327 refuses it in the database, and
   * losing it from this list would mean the save tried and failed. It is put
   * back rather than the drag being fought, so the board stays honest about
   * what the assessment contains.
   */
  function setChosen(ids: string[]) {
    const byAllocation = new Map(subjects.map((subject) => [subject.allocationId, subject]));
    const next: DraftSubject[] = [];
    const seen = new Set<string>();

    for (const id of ids) {
      const kept = byAllocation.get(id);
      if (kept) {
        next.push(kept);
        seen.add(id);
        continue;
      }
      const allocation = allocationById.get(id);
      if (!allocation) continue;
      next.push(draftFor(allocation, defaults));
      setIdentity((current) =>
        current[id] ? current : { ...current, [id]: { mapId: null, markCount: 0, columns: {} } },
      );
      seen.add(id);
    }

    // Anything marked that the board dropped goes back on the end, because the
    // database will not let it go and a list that disagrees is worse than one
    // that refuses.
    for (const subject of subjects) {
      if (!seen.has(subject.allocationId) && lockedSubjects.has(subject.allocationId)) {
        next.push(subject);
      }
    }

    setSubjects(next);
  }

  function removeSubject(allocationId: string) {
    if (lockedSubjects.has(allocationId)) return;
    setSubjects((current) => current.filter((s) => s.allocationId !== allocationId));
  }

  function save() {
    startTransition(async () => {
      const done = toastResult(
        await saveExamStructure({
          exam_id: examId,
          class_id: currentClassId,
          subjects: subjects.map((subject) => {
            const entry = identity[subject.allocationId];
            return {
              mapId: entry?.mapId ?? '',
              allocationId: subject.allocationId,
              countsToTotal: subject.countsToTotal,
              entryMode: subject.entryMode,
              gradeScaleId: subject.gradeScaleId,
              passMarks: subject.passMarks,
              columns: subject.columns.map(function post(column): PostedColumn {
                const split = column.parts.length > 0;
                /* A split column's maximum is the sum of its parts, and
                   `max_marks` is NOT NULL with a `> 0` CHECK — so the derived
                   figure is what goes on the wire. The database recomputes it
                   from the components a moment later and agrees. */
                const derived = split ? columnMax(column) : null;

                return {
                  activityId: entry?.columns[column.key]?.activityId ?? '',
                  name: column.name.trim(),
                  maxMarks: derived === null ? column.maxMarks : String(derived),
                  minPassMarks: column.minPassMarks,
                  convertsTo: column.convertsTo,
                  entryMode: column.entryMode,
                  gradeScaleId: column.gradeScaleId,
                  calcIncluded: column.calcIncluded,
                  parts: column.parts.map(post),
                };
              }),
            };
          }),
        }),
        'Assessment updated.',
      );
      // Refresh rather than reconcile by hand: the save mints ids for
      // everything new, and the screen must be holding the real ones before the
      // next save or it would insert them a second time.
      if (done) router.refresh();
    });
  }

  const marked = subjects.filter(
    (subject) => (identity[subject.allocationId]?.markCount ?? 0) > 0,
  ).length;

  /** How many classes this assessment already examines in at least one subject. */
  const started = classes.filter((klass) => (builtPerClass[klass.id] ?? 0) > 0).length;

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------- Class tabs */}
      {classes.length > 1 && (
        /*
          ── Why the rail says what switching does ───────────────────────────
          Each class loads its own rows and saves on its own, and the screen
          never said so: the rail was a bare "CLASS" caption over seven chips,
          and the Save bar at the foot named a subject count with no class on
          it. Somebody who set up four classes and pressed Save once had every
          reason to think they had saved four.
        */
        <div className="rounded-card border border-card-border bg-card p-3 shadow-[var(--card-shadow)] sm:p-3.5">
          <p className="text-sm font-semibold">Which class are you setting up?</p>
          <p className="mt-0.5 mb-2.5 text-xs text-muted-foreground">
            Each class is set up and saved on its own — switching classes here leaves nothing
            behind, so save before you move.
            {classes.length > 1 && (
              <>
                {' '}
                <span className={cn('font-medium', started < classes.length && 'text-warning-strong')}>
                  {started} of {classes.length} {started === 1 ? 'has' : 'have'} subjects on them
                  {started === classes.length ? '.' : ' so far.'}
                </span>
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
          {classes.map((klass) => {
            const on = klass.id === currentClassId;
            return (
              /*
                A link, not client state: each class loads its own stored rows
                and their mark counts, and holding several classes' unsaved
                edits at once would make one Save mean four different things.
              */
              <Link
                key={klass.id}
                href={
                  classHref
                    ? classHref.replace(':classId', klass.id)
                    : `/exams/${examId}/edit?class=${klass.id}`
                }
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm whitespace-nowrap transition-colors',
                  /* Primary, not info. The step rail above and the Save button
                     below are both the primary green; a blue "you are here" in
                     between reads as a third, unrelated kind of state. */
                  on
                    ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                    : 'border-input bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground',
                )}
              >
                {on && <Check className="size-3.5" aria-hidden />}
                {klass.name}
                {/* The figure that turns the rail into a worklist. A class with
                    nothing on it is the one still to do, and until now it
                    looked exactly like the six that were finished. */}
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums',
                    (builtPerClass[klass.id] ?? 0) === 0
                      ? 'bg-warning-subtle text-warning-strong'
                      : on
                        ? 'bg-primary/15 text-primary-strong'
                        : 'bg-muted text-muted-foreground',
                  )}
                  title={
                    (builtPerClass[klass.id] ?? 0) === 0
                      ? `${klass.name} is not examined in any subject yet`
                      : `${builtPerClass[klass.id]} subject(s) on ${klass.name}`
                  }
                >
                  {builtPerClass[klass.id] ?? 0}
                </span>
              </Link>
            );
          })}
          </div>
        </div>
      )}

      {marked > 0 && (
        <div className="flex items-start gap-3 rounded-xl border border-info/40 bg-info-subtle/40 px-4 py-3 text-sm">
          <span className="mt-0.5 shrink-0 rounded-md bg-info-subtle p-1.5 text-info-strong">
            <Lock className="size-3.5" aria-hidden />
          </span>
          <p>
            <span className="font-medium">
              {marked} of these subjects already {marked === 1 ? 'has' : 'have'} marks against{' '}
              {marked === 1 ? 'it' : 'them'}.
            </span>{' '}
            Headings, maximums and grading can still be changed — those subjects and their marked
            columns simply cannot be removed.
          </p>
        </div>
      )}

      {subjects.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-3 py-12 text-center text-sm text-muted-foreground">
          This class is not examined in any subject in this assessment yet.
        </p>
      ) : (
        <WizardStructureTable
          subjects={subjects}
          allocations={allocationById}
          scales={scales}
          flagged={flagged}
          onChange={setSubjects}
          disabled={!canEdit}
          lockedSubjects={lockedSubjects}
          lockedColumns={markedColumnKeys}
          onRemoveSubject={removeSubject}
        />
      )}

      {/* ------------------------------------------- Choosing and ordering */}
      {canEdit && (
        <div className="space-y-2">
          {adding ? (
            <div className="rounded-lg border border-border p-3">
              <div className="mb-3 flex items-center gap-2">
                <p className="text-sm font-medium">
                  Which subjects this class is examined in, and in what order
                </p>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="ml-auto size-7"
                  onClick={() => setAdding(false)}
                  aria-label="Done"
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </div>

              {/*
                The board, not a row of Add buttons.

                Order is not decoration here: `saveExamStructure` writes the
                array position as `sort_order`, which is the order the subject
                appears in on the entry grid and on the printed card. A flat
                list of Add buttons could express "which subjects" and had no
                way at all to express "in what order", so a school wanting
                English above Mathematics had to remove both and re-add them —
                and could not do even that once a mark had been keyed.
              */}
              <WizardSubjectBoard
                /*
                  The WHOLE class pool, not what is left of it.

                  The board does its own subtracting — it derives the unchosen
                  column as `available` minus `chosen`, and it looks the chosen
                  cards up in the same list. Handing it the pre-filtered
                  remainder left every chosen id with nothing to resolve to, so
                  the chosen column rendered undefined cards and the step
                  crashed.
                */
                available={pool}
                chosen={subjects.map((subject) => subject.allocationId)}
                onChange={setChosen}
                disabled={!canEdit}
              />

              {/*
                The way out of "the subject we need is not on the list".

                This used to be a sentence telling the reader to go to Settings,
                which is three screens and a lost place — and the person who
                notices a missing subject is the one with the picker already
                open. The dialog asks the SAME six questions Settings asks (they
                are one field list, `subject-fields.ts`), so what it writes is
                the school's own subject and not a thinner copy of one.
              */}
              {canAddSubjects && canEdit && (
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border pt-3">
                  <p className="text-sm text-muted-foreground">
                    {available.length === 0 && subjects.length > 0
                      ? `Every subject ${className} takes is already examined here.`
                      : `Not on the list? It can be added to ${className} without leaving this step.`}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="ml-auto"
                    onClick={() => setAddingNew(true)}
                  >
                    <Plus className="size-4" aria-hidden />
                    Add a new subject
                  </Button>
                </div>
              )}

              {available.length === 0 && subjects.length > 0 && !(canAddSubjects && canEdit) && (
                <p className="mt-2 text-sm text-muted-foreground">
                  Every subject this class takes is already examined here.
                </p>
              )}
            </div>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              Choose subjects and order
            </Button>
          )}
        </div>
      )}

      {canAddSubjects && canEdit && (
        <AddSubjectDialog
          open={addingNew}
          onOpenChange={setAddingNew}
          classId={currentClassId}
          className={className}
          sections={sections}
          onAdded={(allocation) => {
            setJustAdded((was) => [...was, allocation]);
            /* Straight into the assessment. Somebody who stopped to create a
               subject in the middle of choosing subjects wanted this one. */
            setSubjects((was) => [...was, draftFor(allocation, defaults)]);
          }}
        />
      )}

      {problems.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {problems.slice(0, 6).map((problem, index) => (
            <li key={`${problem.allocationId}:${problem.field}:${index}`}>{problem.message}</li>
          ))}
          {problems.length > 6 && <li>…and {problems.length - 6} more.</li>}
        </ul>
      )}

      {/* -------------------------------------------------------- Save bar */}
      {/* Opaque on purpose. At `bg-card/80` the table rows it floats over
          showed through it, so the bar read as a rendering fault rather than
          as a bar — and the row half-visible behind it looked editable. */}
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-card border border-card-border bg-card p-3 shadow-[0_-4px_16px_-8px_hsl(var(--shadow-color)/0.28)]">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning-subtle text-warning-strong">
          <Columns2 className="size-4" aria-hidden />
        </span>

        <div className="min-w-0">
          <p className="text-sm font-medium">
            <span className="text-primary-strong">{className}</span>
            {' · '}
            {subjects.length} subject{subjects.length === 1 ? '' : 's'}
            {subjects.length > 0 && (
              <>
                {' · '}out of{' '}
                <span className="tabular-nums">{classTotal(subjects) ?? '—'}</span>
              </>
            )}
          </p>
          {/* One line that always answers "is there anything to do?" */}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {problems.length > 0 ? (
              <span className="font-medium text-warning-strong">
                {problems.length} thing{problems.length === 1 ? '' : 's'} to fix before saving
              </span>
            ) : dirty ? (
              <span className="font-medium text-warning-strong">Unsaved changes</span>
            ) : (
              <>
                <Check className="size-3 text-success-strong" aria-hidden />
                Everything here matches what is saved.
              </>
            )}
            {marked > 0 && (
              <Badge variant="secondary" className="ml-1 text-[10px]">
                marks present
              </Badge>
            )}
          </p>
        </div>

        <div className="ml-auto flex items-center gap-2">
          {/* An outline button, not a ghost one. "Next: review" in ghost grey
              beside a solid Save read as a disabled label rather than as the
              way on to the next step. */}
          {/* Two buttons in one slot, and only one of them is a back button:
              with `backHref` this is the wizard's "Next: review" and must go
              exactly where the wizard says. Without it, it is the way out of
              this screen — so it follows the trail like every other back
              affordance, and the assessment is what it falls back to. */}
          <Button asChild variant="outline">
            {backHref ? (
              <Link href={backHref}>
                Next: review
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            ) : (
              <PreviousPageLink fallbackHref={`/exams/${examId}`}>
                <PreviousPageLabel fallback="Back to the assessment" />
              </PreviousPageLink>
            )}
          </Button>
          {canEdit && (
            <Button
              type="button"
              size="lg"
              disabled={pending || !dirty || problems.length > 0}
              onClick={save}
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              Save changes
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
