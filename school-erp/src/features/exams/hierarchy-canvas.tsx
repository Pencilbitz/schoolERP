'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';

import {
  BookOpen,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  Layers,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
} from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  HIERARCHY_CALC_METHOD_LABELS,
  HIERARCHY_CHILD_LEVEL,
  HIERARCHY_LEVELS,
  HIERARCHY_LEVEL_LABELS,
  HIERARCHY_LEVEL_PLURAL,
  HIERARCHY_LEVEL_SINGULAR,
  countOf,
  type HierarchyLevel,
} from '@/features/exams/hierarchy-schema';
import { STATUS } from '@/features/exams/exam-tones';
import {
  EXAM_ENTRY_MODE_LABELS,
  type ExamEntryMode,
} from '@/features/exams/masters-schema';
import { useTransition } from '@/hooks/use-transition';
import type { ExamStatus } from '@/types/database';
import type { HierarchyNode, HierarchyTree, Lane } from '@/features/exams/hierarchy-tree';
import { CopyStructureDialog } from '@/features/exams/copy-structure-dialog';
import {
  deleteAssessmentNode,
  deleteNodeGroup,
  deleteRubricNode,
} from '@/features/exams/hierarchy-actions';
import { HierarchyPanel } from '@/features/exams/hierarchy-panel';
import { HierarchyWizard } from '@/features/exams/hierarchy-wizard';
import { ImportSubjectsDialog } from '@/features/exams/import-subjects-dialog';
import { deleteActivity, removeSubjectMap } from '@/features/exams/masters-actions';
import { TotalMethodDialog } from '@/features/exams/total-method-dialog';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The examination year as lanes — one per level, each showing only the children
 * of what is open in the lane above.
 *
 * ── Why lanes and not the tree next door ──────────────────────────────────
 * `exam-hierarchy.tsx` draws every branch at once, which is the right picture
 * for "how is the year shaped" and the wrong one for "set this node up". A tree
 * with all five levels open is assessments × subjects × components wide, and
 * the only way to read it is to scroll past everything you are not doing.
 *
 * A lane shows one generation. Opening a card replaces the lane below it rather
 * than growing the drawing, so the canvas is the same size with five levels
 * open as with one. Both views are kept: they answer different questions.
 *
 * ── Why drilling does NOT navigate ────────────────────────────────────────
 * It used to. Every click was a `router.push`, and the loader behind it made
 * sixteen sequential queries to a database ~100ms away — so walking five levels
 * down cost five server round trips, plus a Turbopack compile each in
 * development. The screen read as hung, because for a second or two it was.
 *
 * `loadHierarchy` now fetches the whole term for the chosen class in five
 * parallel rounds, and everything below is filtering an array. Selection is
 * component state; the URL is kept in step with `replaceState` so a node is
 * still a link somebody can send, without a navigation to write it. Only the
 * CLASS and the TERM change what has to be read, so only those two navigate.
 */

/** Every card is the same width, because the connectors are drawn from it. */
const CARD_W = 176;
const CARD_GAP = 22;
const PITCH = CARD_W + CARD_GAP;
/** The height of the band the curves are drawn in, between two lanes. */
const JOIN_H = 56;

/** Where the centre of card `index` sits, measured from the lane's left edge. */
const centreOf = (index: number) => index * PITCH + CARD_W / 2;

/** The five lanes the canvas draws, in order. `session` is the root, not a lane. */
const LANES = HIERARCHY_LEVELS.filter((level) => level !== 'session');

/**
 * One tone per lane, so five rows of near-identical cards stay tellable apart.
 *
 * Colour and edge only — no glass and no elevation, which `globals.css`
 * reserves for dashboards. The tone appears three times per lane and nowhere
 * else: as the caption's dot, as each card's crown, and as the curves feeding
 * the lane. Anything more and five rows of colour becomes noise rather than
 * structure.
 */
const LANE_TONES: Record<
  string,
  { dot: string; crown: string; crownOff: string; curve: string; chip: string }
> = {
  term: {
    dot: 'bg-slate-500',
    crown: 'bg-slate-500',
    crownOff: 'bg-slate-500/25',
    curve: 'text-slate-300 dark:text-slate-600',
    chip: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
  },
  assessment: {
    dot: 'bg-indigo-500',
    crown: 'bg-indigo-500',
    crownOff: 'bg-indigo-500/25',
    curve: 'text-indigo-300 dark:text-indigo-700',
    chip: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300',
  },
  subject: {
    dot: 'bg-teal-500',
    crown: 'bg-teal-500',
    crownOff: 'bg-teal-500/25',
    curve: 'text-teal-300 dark:text-teal-700',
    chip: 'bg-teal-500/10 text-teal-700 dark:text-teal-300',
  },
  activity: {
    dot: 'bg-amber-500',
    crown: 'bg-amber-500',
    crownOff: 'bg-amber-500/25',
    curve: 'text-amber-300 dark:text-amber-700',
    chip: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  rubric: {
    dot: 'bg-rose-500',
    crown: 'bg-rose-500',
    crownOff: 'bg-rose-500/25',
    curve: 'text-rose-300 dark:text-rose-700',
    chip: 'bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
};

export function HierarchyCanvas({
  tree,
  canEdit,
  initial,
}: {
  tree: HierarchyTree;
  canEdit: boolean;
  /** What the URL asked for, so a shared link opens on the same node. */
  initial: { assessment?: string; subject?: string; activity?: string };
}) {
  const router = useRouter();
  const [moving, startMoving] = useTransition();

  /** The open card at each level below the term. Pure client state now. */
  const [chosen, setChosen] = useState<Record<string, string | null>>({
    assessment: initial.assessment ?? null,
    subject: initial.subject ?? null,
    activity: initial.activity ?? null,
  });

  const [openNode, setOpenNode] = useState<HierarchyNode | null>(null);
  const [creating, setCreating] = useState<{
    level: HierarchyLevel;
    parentId: string;
    nextSequence: number;
  } | null>(null);
  const [methodOpen, setMethodOpen] = useState(false);
  const [validating, setValidating] = useState(false);
  /** Off, a card click only drills down; on, it also opens the node's settings. */
  const [quickEdit, setQuickEdit] = useState(false);

  /**
   * What the ⋯ menu opened, and on which card.
   *
   * One piece of state for all three rather than three booleans, because they
   * are mutually exclusive by construction — a menu closes when an item is
   * chosen — and three flags would have let a stray re-render show two.
   */
  const [acting, setActing] = useState<{
    kind: 'copy' | 'import' | 'delete';
    card: HierarchyNode;
  } | null>(null);
  const [removing, startRemoving] = useTransition();

  /* ---------------------------------------------------------------- Lanes */

  /**
   * The five lanes, built by filtering the flat lists on `parentId`.
   *
   * This is the whole reason the loader fetches a term at a time: what used to
   * be a server round trip per level is now four `.filter()` calls, and the
   * canvas redraws in the same frame as the click.
   */
  const lanes = useMemo<Lane[]>(() => {
    const built: Lane[] = [];

    const pick = (cards: HierarchyNode[], wanted: string | null) => {
      const selected = cards.find((card) => card.id === wanted) ?? cards[0] ?? null;
      /* A group has no children, so the lane below keeps the first ordinary
         card rather than emptying out. */
      const feeding = selected && !selected.isGroup
        ? selected
        : (cards.find((card) => !card.isGroup) ?? null);
      return { selected, feeding };
    };

    const terms = pick(tree.terms, tree.termId);
    built.push({
      level: 'term',
      parentId: null,
      cards: tree.terms,
      selectedId: terms.selected?.id ?? null,
      laneParentId: terms.feeding?.id ?? null,
    });
    if (!terms.feeding) return built;

    const assessmentCards = tree.assessments.filter(
      (card) => card.parentId === terms.feeding!.id,
    );
    const assessments = pick(assessmentCards, chosen.assessment);
    built.push({
      level: 'assessment',
      parentId: terms.feeding.id,
      cards: assessmentCards,
      selectedId: assessments.selected?.id ?? null,
      laneParentId: assessments.feeding?.id ?? null,
    });
    if (!assessments.feeding) return built;

    const subjectCards = tree.subjects.filter(
      (card) => card.parentId === assessments.feeding!.id,
    );
    const subjects = pick(subjectCards, chosen.subject);
    built.push({
      level: 'subject',
      parentId: assessments.feeding.id,
      cards: subjectCards,
      selectedId: subjects.selected?.id ?? null,
      laneParentId: subjects.feeding?.id ?? null,
    });
    if (!subjects.feeding) return built;

    const activityCards = tree.activities.filter(
      (card) => card.parentId === subjects.feeding!.id,
    );
    const activities = pick(activityCards, chosen.activity);
    built.push({
      level: 'activity',
      parentId: subjects.feeding.id,
      cards: activityCards,
      selectedId: activities.selected?.id ?? null,
      laneParentId: activities.feeding?.id ?? null,
    });
    if (!activities.feeding) return built;

    built.push({
      level: 'rubric',
      parentId: activities.feeding.id,
      cards: tree.rubrics.filter((card) => card.parentId === activities.feeding!.id),
      selectedId: null,
      laneParentId: null,
    });

    return built;
  }, [tree, chosen]);

  /** The chain from the term down to what is open — the path strip. */
  const path = useMemo(
    () =>
      lanes
        .map((lane) => lane.cards.find((card) => card.id === lane.selectedId))
        .filter((card): card is HierarchyNode => Boolean(card)),
    [lanes],
  );

  /**
   * Choosing a card keeps every choice ABOVE it and drops every one below.
   *
   * Dropping the lower ones is the point: a different assessment cannot keep
   * the subject that was open, because that subject belonged to the assessment
   * being left. The URL follows with `replaceState` — same link, no navigation.
   */
  const choose = useCallback(
    (card: HierarchyNode) => {
      const order = ['assessment', 'subject', 'activity'] as const;
      const at = order.indexOf(card.level as (typeof order)[number]);

      /*
        A RUBRIC is not in that list — it is the bottom of the tree and opening
        one changes no lane below it. But it still has settings, so the early
        return has to come after the panel is opened, not before: putting it
        first made a rubric card the one card on the canvas that Quick edit
        could not open.
      */
      if (at < 0) {
        if (quickEdit) setOpenNode(card);
        return;
      }

      /**
       * Worked out here and not inside the updater.
       *
       * It used to write the URL from inside `setChosen`'s callback, which is
       * a side effect in a function React is allowed to call more than once
       * per commit — under StrictMode it calls it exactly twice. The answer
       * was the same both times so nothing broke, but a history write that
       * fires an unknown number of times is a bug waiting for the first
       * `pushState`. The next state is derivable without the updater, so it is
       * derived.
       */
      const next = { ...chosen, [card.level]: card.id };
      for (const lower of order.slice(at + 1)) next[lower] = null;
      setChosen(next);

      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.set('view', 'lanes');
        if (tree.classId) url.searchParams.set('class', tree.classId);
        url.searchParams.set('term', tree.termId);
        for (const level of order) {
          if (next[level]) url.searchParams.set(level, next[level] as string);
          else url.searchParams.delete(level);
        }
        window.history.replaceState(null, '', url);
      }

      if (quickEdit) setOpenNode(card);
    },
    [chosen, quickEdit, tree.classId, tree.termId],
  );

  /** A term changes what the server has to read, so this one really navigates. */
  const goToTerm = useCallback(
    (card: HierarchyNode) => {
      if (quickEdit) setOpenNode(card);
      if (card.id === tree.termId) return;
      startMoving(() =>
        router.push(
          `/exams/hierarchy?view=lanes&class=${tree.classId}&term=${card.id}`,
        ),
      );
    },
    [router, tree.classId, tree.termId, quickEdit],
  );

  /**
   * Deleting a card, whichever kind it is.
   *
   * Five different tables and five different actions behind one menu item,
   * because "delete" is what the person means and the table it lands in is
   * not their problem. Every one of these refuses when the row has been used —
   * a marked component, a graded statement, an assessment somebody has
   * published — and the refusal arrives as the toast, so the sentence a school
   * reads is written where the fact is known.
   *
   * A TERM has no entry at all: terms are an academic master shared with the
   * timetable and the fee calendar, and the examination module has never been
   * able to delete one. An item that always failed would be worse than none.
   */
  const removeNode = useCallback(
    (card: HierarchyNode) => {
      startRemoving(async () => {
        const result = card.isGroup
          ? await deleteNodeGroup(card.id, card.level === 'term' ? 'term' : 'assessment')
          : card.level === 'assessment'
            ? await deleteAssessmentNode(card.id)
            : card.level === 'subject'
              ? await removeSubjectMap(card.id)
              : card.level === 'activity'
                ? await deleteActivity(card.id)
                : await deleteRubricNode(card.id);

        if (!toastResult(result, `${card.name} removed.`)) return;

        setActing(null);
        /* The panel and the lanes below can both be pointed at what has just
           gone. Clearing them here means the redraw lands on a card that
           exists rather than on an id nothing resolves. */
        setOpenNode((open) => (open?.id === card.id ? null : open));
        setChosen((was) =>
          Object.fromEntries(
            Object.entries(was).map(([level, id]) => [level, id === card.id ? null : id]),
          ),
        );
        router.refresh();
      });
    },
    [router],
  );

  const problems = useMemo(
    () =>
      [...tree.terms, ...tree.assessments, ...tree.subjects, ...tree.activities].filter(
        (card) => card.missing.length > 0,
      ),
    [tree],
  );
  const problemCount = problems.reduce((total, card) => total + card.missing.length, 0);

  const canvasWidth = useMemo(
    () =>
      Math.max(
        /* +1 for the "Create New" card, which is part of every lane's width. */
        ...lanes.map((lane) => (lane.cards.length + 1) * PITCH),
        3 * PITCH,
      ),
    [lanes],
  );

  if (!tree.ready) {
    return (
      <EmptyState
        icon={Layers}
        title="Create an academic session first"
        description="Add a school year before you set up the exam groups."
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------- The controls */}
      <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />

        {/*
          Three groups, left to right: WHAT is being configured, HOW its totals
          are worked out, and the two switches that change what this screen
          does. The first build put all six controls in one flex row with
          `mt-4` on half of them to fake a baseline; they are grouped and
          separated now, so the row reads as three decisions rather than six
          widgets.
        */}
        <div className="flex flex-wrap items-stretch divide-x divide-border">
          <div className="flex items-center gap-3 px-4 py-3">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
              aria-hidden
            >
              <Layers className="size-4.5" />
            </span>
            <label className="block">
              <span className="mb-0.5 block text-[10px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                Class
              </span>
              <select
                value={tree.classId}
                disabled={moving || tree.classes.length === 0}
                onChange={(event) =>
                  startMoving(() =>
                    router.push(`/exams/hierarchy?view=lanes&class=${event.target.value}`),
                  )
                }
                className="-ml-1 h-6 max-w-[190px] rounded border-0 bg-transparent px-1 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60"
              >
                {tree.classes.length === 0 && <option value="">No classes yet</option>}
                {tree.classes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex min-w-0 items-center gap-2 px-4 py-3">
            <span className="min-w-0">
              <span className="mb-0.5 block text-[10px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                Total marks
              </span>
              <span className="flex items-center gap-2 text-sm">
                <span className="font-semibold capitalize">{tree.totalMethod}</span>
                <span className="truncate text-muted-foreground">
                  {tree.totalMethodScope === 'class'
                    ? `set for ${tree.className}`
                    : tree.totalMethodScope === 'school'
                      ? 'the school’s answer'
                      : 'nobody has said otherwise'}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setMethodOpen(true)}
                    className="shrink-0 font-medium text-primary underline-offset-2 hover:underline"
                  >
                    Change
                  </button>
                )}
              </span>
            </span>
          </div>

          <div className="ml-auto flex items-center gap-2 px-4 py-3">
            {moving && (
              <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
            )}
            {canEdit && (
              <button
                type="button"
                role="switch"
                aria-checked={quickEdit}
                onClick={() =>
                  setQuickEdit((was) => {
                    /* Leaving the panel up after the switch that opens it has
                       been turned off would make the switch look broken. */
                    if (was) setOpenNode(null);
                    return !was;
                  })
                }
                title="On, clicking a card opens its settings beside the canvas. Off, a click only opens that card’s children below."
                className={cn(
                  'inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                  quickEdit
                    ? 'border-primary/40 bg-primary/10 text-primary'
                    : 'border-border text-muted-foreground hover:bg-accent/40',
                )}
              >
                <Pencil className="size-3.5" aria-hidden />
                Quick edit
                <span
                  className={cn(
                    'relative block h-3.5 w-7 rounded-full transition-colors',
                    quickEdit ? 'bg-primary' : 'bg-muted-foreground/30',
                  )}
                  aria-hidden
                >
                  <span
                    className={cn(
                      'absolute top-0.5 left-0.5 block size-2.5 rounded-full bg-background transition-transform',
                      quickEdit && 'translate-x-3.5',
                    )}
                  />
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setValidating((was) => !was)}
              title={
                problemCount > 0
                  ? `${problemCount} things this term has not been told, for ${tree.className}. Click to list them.`
                  : `Nothing in this term is missing for ${tree.className}.`
              }
              className={cn(
                'inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors',
                problemCount > 0
                  ? 'border-rose-300 bg-rose-500/10 text-rose-700 hover:bg-rose-500/15 dark:border-rose-800 dark:text-rose-300'
                  : 'border-emerald-300 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:border-emerald-800 dark:text-emerald-300',
              )}
            >
              {problemCount > 0 ? (
                <CircleAlert className="size-3.5" aria-hidden />
              ) : (
                <ShieldCheck className="size-3.5" aria-hidden />
              )}
              {problemCount > 0 ? `${problemCount} to configure` : 'All set up'}
            </button>
          </div>
        </div>

        {/* Where you are, and what the badges on the cards mean. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-surface/40 px-4 py-2">
          <nav aria-label="Where you are" className="flex min-w-0 items-center gap-1.5">
            {path.map((card, index) => (
              <span key={card.id} className="flex min-w-0 items-center gap-1.5">
                {index > 0 && (
                  <ChevronRight
                    className="size-3 shrink-0 text-muted-foreground/50"
                    aria-hidden
                  />
                )}
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    LANE_TONES[card.level]?.dot,
                  )}
                  aria-hidden
                />
                <span
                  className={cn(
                    'truncate text-xs',
                    index === path.length - 1
                      ? 'font-semibold text-foreground'
                      : 'text-muted-foreground',
                  )}
                >
                  {card.name}
                </span>
              </span>
            ))}
          </nav>

          {/*
            The M / G / S / C legend that used to sit here is gone with the
            badges it explained. A key 400px from the thing it decodes is read
            once and then guessed at; the cards say "Must pass" and
            "Co-scholastic" in words now, and say nothing where the answer is
            the ordinary one.
          */}
          <span className="ml-auto text-[11px] text-muted-foreground">
            {`${tree.className} · ${tree.sessionName}`}
          </span>
        </div>

        {validating && (
          <div className="border-t border-border px-4 py-3">
            {problems.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-300">
                <Check className="size-4" aria-hidden />
                Everything for this term is set up.
              </p>
            ) : (
              <ul className="space-y-1.5">
                <li className="pb-1 text-xs text-muted-foreground">
                  {`Everything this term has not been told, for ${tree.className}. Another class can be short of different things.`}
                </li>
                {problems.map((card) => (
                  <li key={`${card.level}-${card.id}`} className="flex gap-2 text-sm">
                    <span
                      className={cn(
                        'mt-1.5 size-1.5 shrink-0 rounded-full',
                        LANE_TONES[card.level]?.dot,
                      )}
                      aria-hidden
                    />
                    <span>
                      <button
                        type="button"
                        onClick={() => card.level !== 'term' && choose(card)}
                        className="text-left font-medium underline-offset-2 hover:underline"
                      >
                        {card.name}
                      </button>
                      <span className="text-muted-foreground">
                        {` — ${HIERARCHY_LEVEL_SINGULAR[card.level]}: `}
                        {card.missing.join('; ')}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {tree.truncated.length > 0 && (
          <p className="border-t border-border bg-amber-500/10 px-4 py-2 text-xs text-amber-800 dark:text-amber-200">
            {`This term has more ${tree.truncated.join(' and ')} than one screen can hold, so not all of them are drawn. Narrow to a class with fewer, or set them up from the assessment’s own page.`}
          </p>
        )}
      </section>

      {/* --------------------------------------------------------- The canvas */}
      <section className="overflow-x-auto rounded-card border border-card-border bg-card p-6 shadow-[var(--card-shadow)]">
        {lanes.length === 0 || lanes[0].cards.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="This year has no terms yet"
            description="Terms are created in Academic Structure. Once one exists, everything below it is set up here."
          />
        ) : (
          <div style={{ width: canvasWidth }}>
            {LANES.map((level, laneIndex) => {
              const lane = lanes.find((row) => row.level === level);
              const parentLane = laneIndex > 0 ? lanes[laneIndex - 1] : null;

              /* A lane with no parent open is not drawn at all — an empty row
                 with a caption on it says "there is nothing here", which is a
                 different and wrong statement. */
              if (!lane) return null;

              const parentIndex = parentLane
                ? parentLane.cards.findIndex((card) => card.id === parentLane.laneParentId)
                : -1;
              const tone = LANE_TONES[level];

              return (
                <div key={level}>
                  {/*
                    The lane's name, written along the top rather than rotated
                    down the side. Ninety degrees of head-tilt per row was the
                    single least readable thing on the canvas, and the caption
                    has room for the count as well — so a lane says how many
                    cards it holds without the reader counting them.

                    Above the connectors, not below: the caption belongs to the
                    cards it names, and sitting it between the lines and the
                    cards put the label inside the join band it was captioning
                    its way out of.
                  */}
                  <div className={cn('flex items-baseline gap-2', laneIndex > 0 && 'mt-5')}>
                    <span
                      className={cn('size-2 shrink-0 rounded-full', tone.dot)}
                      aria-hidden
                    />
                    <h2 className="text-[11px] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                      {HIERARCHY_LEVEL_LABELS[level]}
                    </h2>
                    {/*
                      Assessments and combined columns share this lane but are
                      not the same thing, and the card above says "5
                      assessments" while the lane drew seven cards. Counted
                      apart, so the two numbers agree.
                    */}
                    <span className="text-[11px] tabular-nums text-muted-foreground/70">
                      {lane.cards.filter((card) => !card.isGroup).length}
                    </span>
                    {lane.cards.some((card) => card.isGroup) && (
                      <span className="text-[11px] text-muted-foreground/70">
                        {`+ ${lane.cards.filter((card) => card.isGroup).length} combined`}
                      </span>
                    )}
                  </div>

                  {parentLane && parentIndex >= 0 ? (
                    <Join
                      from={centreOf(parentIndex)}
                      to={lane.cards.map((_, index) => centreOf(index))}
                      width={canvasWidth}
                      tone={tone.curve}
                    />
                  ) : (
                    <div className="h-2.5" aria-hidden />
                  )}

                  <div className="flex items-stretch" style={{ gap: CARD_GAP }}>
                    {lane.cards.map((card) => {
                      /* An assessment is the only level where "what this
                         examines" is a complete answer, so it is the only one
                         with subjects to import or a structure to copy. A
                         combined column has neither: it is a reading of its
                         siblings, not a place marks are kept. */
                      const isAssessment = card.level === 'assessment' && !card.isGroup;
                      const childLevel = HIERARCHY_CHILD_LEVEL[card.level];

                      return (
                        <Card
                          key={card.id}
                          card={card}
                          tone={tone}
                          selected={lane.selectedId === card.id}
                          feeding={
                            lane.laneParentId === card.id && lane.selectedId !== card.id
                          }
                          open={openNode?.id === card.id}
                          quickEdit={quickEdit}
                          onOpen={() => (level === 'term' ? goToTerm(card) : choose(card))}
                          menu={
                            <CardMenu
                              card={card}
                              canEdit={canEdit}
                              onEdit={() => setOpenNode(card)}
                              onImport={
                                isAssessment && canEdit && tree.classId
                                  ? () => setActing({ kind: 'import', card })
                                  : null
                              }
                              onCopy={
                                isAssessment && canEdit && tree.classId
                                  ? () => setActing({ kind: 'copy', card })
                                  : null
                              }
                              onAddChild={
                                canEdit && childLevel && !card.isGroup
                                  ? () =>
                                      setCreating({
                                        level: childLevel,
                                        /* The card itself is the parent here,
                                           not the lane's — "add a subject to
                                           THIS assessment" is the whole point
                                           of the item. */
                                        parentId: card.id,
                                        nextSequence: card.childCount + 1,
                                      })
                                  : null
                              }
                              onDelete={
                                /* A term is an academic master; nothing here
                                   has ever been able to delete one. */
                                canEdit && !(card.level === 'term' && !card.isGroup)
                                  ? () => setActing({ kind: 'delete', card })
                                  : null
                              }
                            />
                          }
                        />
                      );
                    })}

                    {canEdit && (
                      <CreateCard
                        /* Three identical dashed cards reading "Create New",
                           one per lane, told a reader nothing about which
                           level they were adding to — and the lanes they sat
                           in were the only difference between them. */
                        label={`Add ${HIERARCHY_LEVEL_SINGULAR[level]}`}
                        /* A closed term refuses everything filed under it —
                           see `saveAssessmentNode` — so offering the form and
                           then refusing the save is a round trip to a sentence
                           the card could have said first. */
                        closed={
                          parentLane && parentIndex >= 0
                            ? parentLane.cards[parentIndex].isActive === false
                              ? `${parentLane.cards[parentIndex].name} is closed, so nothing new can be filed under it.`
                              : null
                            : null
                        }
                        onClick={() =>
                          setCreating({
                            level,
                            /* `parentId`, never `laneParentId`: the first is
                               what a card in this lane hangs FROM, the second
                               is a card IN it. */
                            parentId: lane.parentId ?? '',
                            nextSequence:
                              lane.cards.reduce(
                                (highest, card) => Math.max(highest, card.sequence),
                                0,
                              ) + 1,
                          })
                        }
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <HierarchyPanel
        key={openNode?.id ?? 'none'}
        node={openNode}
        open={Boolean(openNode)}
        onClose={() => setOpenNode(null)}
        tree={tree}
        lanes={lanes}
        canEdit={canEdit}
      />

      <HierarchyWizard
        open={Boolean(creating)}
        level={creating?.level ?? 'assessment'}
        parentId={creating?.parentId ?? ''}
        nextSequence={creating?.nextSequence ?? 1}
        tree={tree}
        lanes={lanes}
        onClose={() => setCreating(null)}
      />

      <TotalMethodDialog
        open={methodOpen}
        onClose={() => setMethodOpen(false)}
        classId={tree.classId}
        className={tree.className}
        method={tree.totalMethod}
        scope={tree.totalMethodScope}
      />

      {/*
        The three acts the card menu opens.

        Keyed on the card so re-opening the menu on a different assessment
        mounts a fresh dialog: both of these read on open and hold a draft, and
        a kept instance would have shown the last card's subjects under this
        card's name.
      */}
      {acting?.kind === 'copy' && (
        <CopyStructureDialog
          key={`copy:${acting.card.id}`}
          node={acting.card}
          tree={tree}
          open
          onOpenChange={(next) => !next && setActing(null)}
        />
      )}

      {acting?.kind === 'import' && (
        <ImportSubjectsDialog
          key={`import:${acting.card.id}`}
          examId={acting.card.id}
          examName={acting.card.name}
          classId={tree.classId}
          className={tree.className}
          open
          onOpenChange={(next) => !next && setActing(null)}
        />
      )}

      {acting?.kind === 'delete' && (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && !removing && setActing(null)}
          title={`Delete ${acting.card.name}?`}
          description={describeDeletion(acting.card, tree.className)}
          confirmLabel={acting.card.level === 'subject' ? 'Remove it' : 'Delete it'}
          destructive
          onConfirm={() => removeNode(acting.card)}
        />
      )}
    </div>
  );
}

/**
 * What deleting this card actually takes with it, said before it happens.
 *
 * Each level loses a different amount, and the difference matters: removing a
 * subject from an assessment leaves the subject on the class, while deleting
 * an assessment leaves nothing at all. The server refuses every one of these
 * when the row has been used — this is the sentence for the case where it
 * will succeed.
 */
function describeDeletion(card: HierarchyNode, className: string): string {
  if (card.isGroup) {
    return 'The combined column goes, and the assessments it combined stay exactly as they are. It was only a reading of them, not a place where marks were kept.';
  }
  switch (card.level) {
    case 'assessment':
      return `Everything inside it goes with it: the subjects it examines, the components inside those, and its place in the term. This is refused outright if any mark has been keyed against it or any result published from it.`;
    case 'subject':
      return `It stops being examined in this assessment for ${className}. The subject itself stays on the class, and every other assessment keeps it. Refused if marks have been keyed.`;
    case 'activity':
      return 'The component goes, along with the statements under it. Refused if marks have been keyed against it.';
    default:
      return 'The statement goes. Refused if it has already been graded for a child.';
  }
}

/* -------------------------------------------------------------------------- */
/* A card                                                                     */
/* -------------------------------------------------------------------------- */

type Tone = (typeof LANE_TONES)[string];

/**
 * What a card SAYS, level by level.
 *
 * ── Why the card carries figures at all ───────────────────────────────────
 * It used to carry one: the maximum, or an em-dash where there was none.
 * Everything else a person came to this screen to check — what an assessment
 * is worth, what a subject is passed at, whether marks or grades are keyed,
 * which stage the assessment has reached — was a click into the panel, per
 * card, and the answer closed the moment it was read. Comparing two subjects
 * meant opening two panels and remembering the first.
 *
 * So each level names the two or three facts somebody actually compares ACROSS
 * a lane, and they are printed in the same place on every card. Three is the
 * ceiling: a fourth row makes the name the smallest thing on the card, and the
 * name is what the eye lands on first.
 *
 * A fact with no answer is LEFT OUT rather than printed as a dash. An empty
 * row says "this is unset and that might be wrong", which is the validator's
 * job — and most of these are optional by design, so dashes would be a lane of
 * false alarms.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** `2026-04-01` → `1 Apr`. Split, never parsed: `new Date('…')` is UTC, and
    IST would read a term that opens on the 1st as opening on the 1st while a
    western timezone read it as the 31st. */
function shortDate(iso: string): string {
  const [, month, day] = iso.split('-').map(Number);
  return `${day} ${MONTHS[month - 1] ?? ''}`.trim();
}

interface Fact {
  label: string;
  value: string;
}

function factsFor(card: HierarchyNode): Fact[] {
  const facts: Fact[] = [];
  const detail = card.detail;

  const outOf = () => {
    if (card.maxMarks != null) facts.push({ label: 'Out of', value: String(card.maxMarks) });
  };
  const dates = () => {
    if (!detail.startDate || !detail.endDate) return;
    const from = shortDate(detail.startDate);
    const to = shortDate(detail.endDate);
    /* `13 Jul – 17 Jul` says July twice in 100px. One month, one name. */
    const sameMonth = detail.startDate.slice(0, 7) === detail.endDate.slice(0, 7);
    facts.push({
      label: 'Runs',
      value: sameMonth ? `${from.split(' ')[0]} – ${to}` : `${from} – ${to}`,
    });
  };

  if (card.isGroup) {
    /* A group holds no marks. What it is out of and how it reads its members
       is the whole of it. */
    outOf();
    const method = HIERARCHY_CALC_METHOD_LABELS[
      detail.calcMethod as keyof typeof HIERARCHY_CALC_METHOD_LABELS
    ];
    if (method) {
      facts.push({
        label: 'Reads',
        value: detail.calcMethod === 'best_of' ? `Best of ${detail.bestOfN ?? '?'}` : method,
      });
    }
    return facts;
  }

  switch (card.level) {
    case 'term':
      if (detail.weightage != null) {
        facts.push({ label: 'Weight', value: `${detail.weightage}%` });
      }
      dates();
      outOf();
      break;

    case 'assessment':
      outOf();
      if (detail.weightage != null) {
        facts.push({ label: 'Weight', value: `${detail.weightage}%` });
      }
      dates();
      break;

    case 'subject':
      outOf();
      if (detail.passMarks != null) {
        facts.push({ label: 'Pass', value: String(detail.passMarks) });
      }
      /* Marks is the default and would print on nearly every card. The other
         three are the ones that change what a teacher is shown. */
      if (detail.entryMode && detail.entryMode !== 'marks') {
        facts.push({
          label: 'Keyed as',
          value: EXAM_ENTRY_MODE_LABELS[detail.entryMode as ExamEntryMode] ?? detail.entryMode,
        });
      }
      break;

    case 'activity':
      outOf();
      /* Only when it is not itself: a component out of 20 that converts to 20
         is the ordinary case and saying so twice is noise. */
      if (detail.convertsTo != null && detail.convertsTo !== card.maxMarks) {
        facts.push({ label: 'Counts as', value: String(detail.convertsTo) });
      }
      if (detail.passMarks != null) {
        facts.push({ label: 'Pass', value: String(detail.passMarks) });
      }
      break;

    default:
      break;
  }

  return facts.slice(0, 3);
}

/**
 * The exceptions, as words.
 *
 * ── Why not the four coloured letters this replaced ───────────────────────
 * The card used to end in up to four 16px circles reading M, G, S and C, with
 * a legend in the header bar saying which was which. Two things were wrong
 * with it. The legend was 400px away from the badge it explained, so reading a
 * card meant looking somewhere else and coming back; and S — scholastic — was
 * on nearly every card in every lane, which is six identical badges saying
 * "ordinary". A badge that is almost always present carries no information and
 * costs the attention of one that is rare.
 *
 * So: words, on the card, and only for what is NOT the default. Scholastic is
 * silent; co-scholastic is named. The legend is gone with them.
 */
interface Flag {
  text: string;
  tone: string;
  hint: string;
}

const FLAG_TONES = {
  off: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
  group: 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
  co: 'bg-orange-500/12 text-orange-700 dark:text-orange-300',
  must: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  excluded: 'bg-amber-500/12 text-amber-800 dark:text-amber-300',
} as const;

function flagsFor(card: HierarchyNode): Flag[] {
  const flags: Flag[] = [];

  if (!card.isActive) {
    flags.push(
      card.level === 'term' && !card.isGroup
        ? {
            text: 'Closed',
            tone: FLAG_TONES.off,
            hint: 'This term is closed. Nothing new can be filed under it and it is counted by nothing.',
          }
        : {
            text: 'Off',
            tone: FLAG_TONES.off,
            hint: 'Switched off. The report card ignores it, so it combines nothing.',
          },
    );
  }

  if (card.isGroup) {
    flags.push({
      text: 'Combined column',
      tone: FLAG_TONES.group,
      hint: 'Marks are not entered against this. It is calculated from the columns beside it and printed as one column.',
    });
  }

  if (card.scholastic === 'co_scholastic' && card.level !== 'rubric' && !card.isGroup) {
    flags.push({
      text: 'Co-scholastic',
      tone: FLAG_TONES.co,
      hint: 'Graded, and outside the academic total.',
    });
  }

  if (card.isMandatory) {
    flags.push({
      text: 'Must pass',
      tone: FLAG_TONES.must,
      hint: 'Failing this fails the child overall.',
    });
  }

  if (card.level === 'subject' && card.detail.countsToTotal === false) {
    flags.push({
      text: 'Not in total',
      tone: FLAG_TONES.excluded,
      hint: 'Marked and printed, but left out of the total and the percentage.',
    });
  }

  if (card.level === 'activity' && card.detail.calcIncluded === false) {
    flags.push({
      text: 'Not in total',
      tone: FLAG_TONES.excluded,
      hint: 'Entered and printed, but the subject total is calculated without it.',
    });
  }

  return flags;
}

/**
 * One node, in four bands.
 *
 * ── Why bands and not four corners ────────────────────────────────────────
 * The first build hung one fact in each corner of the card — sequence
 * top-left, warning top-right, group bottom-left, child count bottom-right,
 * chips floating across the middle of that. Five facts, five positions, and no
 * two cards read the same way because most cards do not carry all five. So the
 * eye had to search every corner of every card for the one thing it wanted.
 *
 * Now there is a crown that carries the lane's colour, a head that carries the
 * NAME and nothing competing with it, a figures block in the same place on
 * every card, and a footer saying what is underneath. A fact that is absent
 * leaves its slot empty instead of moving the others, so scanning down a lane
 * is scanning one column.
 */
function Card({
  card,
  tone,
  selected,
  feeding,
  open,
  quickEdit,
  onOpen,
  menu,
}: {
  card: HierarchyNode;
  tone: Tone;
  selected: boolean;
  /**
   * The lane below belongs to this card, but something else is selected —
   * which happens when a group is open, because a group has no children.
   * Marked faintly so the curves below are never leaving a plain card.
   */
  feeding: boolean;
  open: boolean;
  quickEdit: boolean;
  onOpen: () => void;
  /** The ⋯ menu, built by the canvas because the acts are the canvas's. */
  menu?: React.ReactNode;
}) {
  const facts = factsFor(card);
  const flags = flagsFor(card);
  const childLevel = HIERARCHY_CHILD_LEVEL[card.level];
  const stage = card.level === 'assessment' && !card.isGroup
    ? STATUS[card.detail.status as ExamStatus]
    : undefined;

  return (
    /*
      ── Why the card is a div with a button inside it, and not a button ────
      It WAS one button wrapping everything, which is the right shape right up
      until the card has to carry an act of its own. A `<button>` inside a
      `<button>` is invalid HTML; browsers close the outer one at the inner
      tag, so the content after it falls out of the card's own hit area and
      React's event tree stops matching the DOM's.

      So: the div is the card, one transparent button fills it and takes the
      click, and the content sits above that button but is made transparent to
      the pointer. The ⋯ turns pointer events back on for itself alone, which
      is the whole trick — everything else on the card still behaves as one
      surface, and the menu is the one place a click means something different.
    */
    <div
      style={{ width: CARD_W }}
      className={cn(
        'group relative flex shrink-0 flex-col overflow-hidden rounded-xl border text-left transition-all',
        'min-h-[150px] bg-card hover:-translate-y-px hover:shadow-sm',
        selected
          ? 'border-primary/70 ring-1 ring-primary/25'
          : feeding
            ? 'border-primary/30'
            : 'border-card-border hover:border-border',
        open && 'ring-2 ring-primary/40',
        /* Switched off, and saying so by weight as well as by word — a closed
           term should not read as loudly as the one the school is in. */
        !card.isActive && 'opacity-70',
      )}
    >
      {/* The hit surface. Behind everything, filling the card, carrying the
          label a screen reader hears — the content above it is decoration as
          far as the pointer is concerned. */}
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? 'true' : undefined}
        title={
          quickEdit ? `Open ${card.name}’s settings` : `Show what is under ${card.name}`
        }
        className="absolute inset-0 z-0 cursor-pointer rounded-xl focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span className="sr-only">
          {quickEdit ? `Open ${card.name}’s settings` : `Show what is under ${card.name}`}
        </span>
      </button>

      {/* The crown. Full tone when this card is the one the lane below hangs
          from, a quarter of it otherwise — so the live path down the canvas is
          readable at a glance without reading a single word. */}
      <span
        className={cn(
          'pointer-events-none relative z-[1] h-[3px] w-full',
          selected || feeding ? tone.crown : tone.crownOff,
        )}
        aria-hidden
      />

      <span className="pointer-events-none relative z-[1] flex flex-1 flex-col gap-1 px-3 pt-2.5 pb-2">
        <span className="flex items-start justify-between gap-1.5">
          <span
            className={cn(
              'flex size-[18px] shrink-0 items-center justify-center rounded-md text-[10px] font-bold tabular-nums',
              tone.chip,
            )}
          >
            {/*
              The POSITION, not the order column. They agree whenever a school
              numbers from one with no gaps and differ exactly when it does
              not — `exam_subject_maps` counts from zero, so the first subject
              of every assessment used to print a number taken from the
              loader's array rather than from itself. And this is the number a
              report card addresses the card by: `$!s3_om` is the third
              subject the card lists.
            */}
            {card.position}
          </span>

          <span className="flex items-center gap-1">
            {/* The stage, where there is one. An assessment's stage decides
                whether anybody may key a mark against it, which is the most
                consequential thing on the card and was not on it at all. */}
            {stage && (
              <span
                className={cn(
                  'rounded px-1.5 py-px text-[9px] font-semibold ring-1 ring-inset',
                  stage.tone,
                )}
                title={stage.hint}
              >
                {stage.short}
              </span>
            )}
            {card.missing.length > 0 && (
              <span className="text-rose-500" title={card.missing.join('; ')}>
                <CircleAlert className="size-3.5" aria-hidden />
              </span>
            )}

            {/* The one part of the card that takes its own clicks. Always
                drawn rather than revealed on hover: a menu nobody can see is
                a menu nobody uses, and a touch screen has no hover at all. */}
            {menu && <span className="pointer-events-auto -mt-0.5 -mr-1">{menu}</span>}
          </span>
        </span>

        {/* A grid item is min-width:auto, so `truncate` alone would widen the
            lane and the curves would point at nothing. Clamped instead. */}
        <span className="line-clamp-2 text-[13px] leading-snug font-semibold break-words">
          {card.name}
        </span>

        {card.shortName && (
          <span className="truncate text-[11px] text-muted-foreground">
            {card.shortName}
          </span>
        )}

        {flags.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {flags.map((flag) => (
              <span
                key={flag.text}
                title={flag.hint}
                className={cn(
                  'rounded px-1 py-px text-[9px] leading-[1.4] font-medium',
                  flag.tone,
                )}
              >
                {flag.text}
              </span>
            ))}
          </span>
        )}

        {/* The figures, label left and answer right, in the same place on
            every card of the lane so a column of them can be read down. */}
        {facts.length > 0 && (
          <span className="mt-auto flex flex-col gap-px pt-1.5">
            {facts.map((fact) => (
              <span key={fact.label} className="flex items-baseline justify-between gap-1.5">
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {fact.label}
                </span>
                <span className="truncate text-[11px] font-semibold tabular-nums">
                  {fact.value}
                </span>
              </span>
            ))}
          </span>
        )}
      </span>

      {/* What is underneath, in words. `6 ›` left a reader to work out six of
          what, and the answer changes with every lane. */}
      <span className="pointer-events-none relative z-[1] flex items-center gap-1.5 border-t border-border/60 bg-surface/50 px-2.5 py-1.5 text-[10px] text-muted-foreground">
        {card.isGroup ? (
          /* No chevron: drilling into a group finds nothing. It combines its
             SIBLINGS, so there is no lane below it to open — the arrow was an
             invitation to a click that does nothing. */
          <span className="truncate">
            {card.memberIds.length === 0
              ? 'Nothing combined yet'
              : `Combines ${countOf(card.level, card.memberIds.length)}`}
          </span>
        ) : childLevel ? (
          <>
            <span className="truncate">
              {card.childCount === 0
                ? `No ${HIERARCHY_LEVEL_PLURAL[childLevel]} yet`
                : countOf(childLevel, card.childCount)}
            </span>
            {card.childCount > 0 && (
              <ChevronRight className="ml-auto size-3 shrink-0" aria-hidden />
            )}
          </>
        ) : (
          <span className="truncate">Statement</span>
        )}
      </span>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The card's own menu                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The ⋯ on a card — what can be done TO this node, as opposed to what is
 * under it.
 *
 * ── Why a menu and not more buttons ───────────────────────────────────────
 * A card is 176px wide and already carries a position, a stage, a warning, a
 * name, a short name, up to three flags, two figures and a footer. Four more
 * affordances would not fit, and the three that matter most are not the ones
 * somebody does most often — drilling in is. So the common act stays the whole
 * card, and the rarer ones live behind one glyph.
 *
 * ── Why the items differ by level ─────────────────────────────────────────
 * Because the acts do. Only an assessment has a structure worth copying and
 * subjects worth importing; a statement has neither and would get a menu of
 * two greyed rows, which teaches a reader that the menu is decoration. Every
 * item drawn here does something.
 */
function CardMenu({
  card,
  canEdit,
  onEdit,
  onAddChild,
  onImport,
  onCopy,
  onDelete,
}: {
  card: HierarchyNode;
  canEdit: boolean;
  onEdit: () => void;
  /** Null where the level has no children — a statement is the bottom. */
  onAddChild: (() => void) | null;
  onImport: (() => void) | null;
  onCopy: (() => void) | null;
  onDelete: (() => void) | null;
}) {
  const childLevel = HIERARCHY_CHILD_LEVEL[card.level];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`What can be done with ${card.name}`}
        title={`What can be done with ${card.name}`}
        className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none data-[state=open]:bg-accent data-[state=open]:text-foreground"
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">
          <span className="capitalize">
            {card.isGroup ? 'combined column' : HIERARCHY_LEVEL_SINGULAR[card.level]}
          </span>
          {` · ${card.name}`}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />

        <DropdownMenuItem onSelect={onEdit}>
          <Pencil className="size-4" aria-hidden />
          {canEdit ? 'Edit settings' : 'View settings'}
        </DropdownMenuItem>

        {onImport && (
          <DropdownMenuItem onSelect={onImport}>
            <BookOpen className="size-4" aria-hidden />
            Import subjects
          </DropdownMenuItem>
        )}

        {onCopy && (
          <DropdownMenuItem onSelect={onCopy}>
            <Copy className="size-4" aria-hidden />
            Copy structure to…
          </DropdownMenuItem>
        )}

        {onAddChild && childLevel && (
          <DropdownMenuItem onSelect={onAddChild}>
            <Plus className="size-4" aria-hidden />
            {`Add ${HIERARCHY_LEVEL_SINGULAR[childLevel].toLowerCase()}`}
          </DropdownMenuItem>
        )}

        {onDelete && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <Trash2 className="size-4" aria-hidden />
              {card.level === 'subject' ? 'Remove from this assessment' : 'Delete'}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function CreateCard({
  label,
  closed,
  onClick,
}: {
  label: string;
  /** The reason nothing may be added here, or null. */
  closed: string | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={Boolean(closed)}
      title={closed ?? undefined}
      style={{ width: CARD_W }}
      className={cn(
        'flex min-h-[150px] shrink-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-surface/30 px-3 text-center text-[13px] font-medium text-muted-foreground transition-colors',
        closed
          ? 'cursor-not-allowed opacity-50'
          : 'hover:border-primary/50 hover:bg-primary/[0.04] hover:text-primary',
      )}
    >
      <span className="flex size-8 items-center justify-center rounded-full border border-dashed border-current opacity-70">
        <Plus className="size-4" aria-hidden />
      </span>
      {closed ? 'Closed' : label}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* The furniture                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The connectors between two lanes.
 *
 * ── Why orthogonal and not curved ─────────────────────────────────────────
 * One cubic per child was the obvious elegant answer and it was wrong here.
 * The band is ~56px tall and a lane can be 1,300px wide, so a curve from the
 * parent to the last child is fifty times wider than it is deep — it renders
 * as a near-horizontal sweep that crosses every other curve at a grazing angle
 * and lands nowhere the eye can follow. Aspect ratio decides this, not taste.
 *
 * So: down, along a shared spine, and down again — with an 8px radius at each
 * turn, which is what stops four right angles per child from reading as a
 * thicket. The geometry is arithmetic (`CARD_W`, `CARD_GAP`), never measured,
 * so the lines cannot lag a frame behind the cards they join.
 */
const CORNER = 8;

function elbow(from: number, to: number, height: number): string {
  const mid = Math.round(height / 2);

  /* A child directly under its parent needs no corners at all, and forcing two
     into it would bow a straight line for no reason. */
  if (Math.abs(to - from) < 1) return `M ${from} 0 V ${height}`;

  const dir = to > from ? 1 : -1;
  /* A very close neighbour has less horizontal room than two radii, so the
     radius shrinks to fit rather than overshooting and drawing a kink. */
  const r = Math.min(CORNER, Math.abs(to - from) / 2);

  return [
    `M ${from} 0`,
    `V ${mid - r}`,
    `Q ${from} ${mid} ${from + dir * r} ${mid}`,
    `H ${to - dir * r}`,
    `Q ${to} ${mid} ${to} ${mid + r}`,
    `V ${height}`,
  ].join(' ');
}

function Join({
  from,
  to,
  width,
  tone,
}: {
  from: number;
  to: number[];
  width: number;
  tone: string;
}) {
  if (to.length === 0) return <div style={{ height: JOIN_H }} aria-hidden />;

  return (
    <svg width={width} height={JOIN_H} className={cn('block', tone)} aria-hidden>
      {to.map((x) => (
        <path
          key={x}
          d={elbow(from, x, JOIN_H)}
          stroke="currentColor"
          strokeWidth={1.5}
          fill="none"
        />
      ))}
      {/* Where each line meets its card, so a connector ends ON something
          rather than running into the card's edge and stopping. */}
      {to.map((x) => (
        <circle key={`dot-${x}`} cx={x} cy={JOIN_H - 3} r={3} fill="currentColor" />
      ))}
    </svg>
  );
}

