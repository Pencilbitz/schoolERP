'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  CircleAlert,
  CircleCheck,
  Copy,
  FileText,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Search,
  Settings2,
  Sparkles,
  TriangleAlert,
  Users,
} from '@/components/icons';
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
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { EmptyState } from '@/components/shared/states';
import { mapReportCardAcrossAssessments } from '@/features/exams/exam-card-actions';
import type {
  MappingCard,
  MappingRow,
  MappingTerm,
} from '@/features/templates/report-card-mapping';
import { CARD_REASON_LABELS, type CardReason } from '@/features/templates/report-card-resolve';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Which report card each assessment prints — stated, and changed here.
 *
 * ── Why this is its own screen ───────────────────────────────────────────
 * The design gallery answers "what cards has this school drawn?". It cannot
 * answer the question a school actually asks in results week — "what will the
 * Half Yearly print for Grade 6?" — because that answer is not a property of
 * any one card. It is the outcome of three axes (class, term, assessment)
 * scored against each other, and the gallery shows one card at a time.
 *
 * So this screen is the other direction: one row per assessment, one cell per
 * class it examines, each saying which card wins and why. The gaps — the cells
 * where nothing wins — are the entire point. They are invisible everywhere else
 * until a publish produces a blank card.
 *
 * ── Why every action here COPIES ─────────────────────────────────────────
 * `attachReportCardToExam`'s note explains it in full: a card with `exam_id`
 * null serves every assessment, and pinning it to one does not "also" pin it —
 * it scores -1 everywhere else and vanishes from every other assessment,
 * silently. So "use this design here" always means "take a copy of it and pin
 * the copy". The general card stays general, and the copy is this assessment's
 * to edit.
 */

const REASON_TONE: Record<CardReason, string> = {
  'pinned-to-exam':
    'bg-emerald-100 text-emerald-700 ring-emerald-300 dark:bg-emerald-500/20 dark:text-emerald-200 dark:ring-emerald-500/30',
  'term-card':
    'bg-violet-100 text-violet-700 ring-violet-300 dark:bg-violet-500/20 dark:text-violet-200 dark:ring-violet-500/30',
  'class-card':
    'bg-sky-100 text-sky-700 ring-sky-300 dark:bg-sky-500/20 dark:text-sky-200 dark:ring-sky-500/30',
  general:
    'bg-slate-100 text-slate-600 ring-slate-300 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-500/30',
  'only-one':
    'bg-slate-100 text-slate-600 ring-slate-300 dark:bg-slate-500/20 dark:text-slate-200 dark:ring-slate-500/30',
  none: 'bg-destructive/10 text-destructive ring-destructive/30',
};

/** The dot that carries the same meaning in a cell too small for words. */
const REASON_DOT: Record<CardReason, string> = {
  'pinned-to-exam': 'bg-emerald-500',
  'term-card': 'bg-violet-500',
  'class-card': 'bg-sky-500',
  general: 'bg-slate-400',
  'only-one': 'bg-slate-400',
  none: 'bg-destructive',
};

/** Which levels a reader is likely to want explained under the matrix. */
const LEGEND: CardReason[] = ['pinned-to-exam', 'term-card', 'class-card', 'general', 'none'];

export function ReportCardMappingScreen({
  sessionName,
  rows,
  cards,
  terms,
  classes,
  unmappedAssessments,
  canEdit,
}: {
  sessionName: string;
  rows: MappingRow[];
  cards: MappingCard[];
  terms: MappingTerm[];
  classes: { id: string; name: string }[];
  unmappedAssessments: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const [query, setQuery] = useState('');
  const [onlyGaps, setOnlyGaps] = useState(false);
  /**
   * Matrix first. Ten assessments stacked as ten cards is a screen and a half
   * that cannot be compared; the same ten as rows of a grid fit above the fold
   * and the gaps line up in a column you can see from across the room.
   */
  const [view, setView] = useState<'matrix' | 'detail'>('matrix');
  /** Which card's panel is open — every option for one design in one place. */
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  /** null = closed; '' = opened from the toolbar; an id = from that row. */
  const [mapping, setMapping] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (onlyGaps && row.gaps === 0) return false;
      if (!needle) return true;
      return (
        row.examName.toLowerCase().includes(needle) ||
        (row.examCode ?? '').toLowerCase().includes(needle) ||
        row.termName.toLowerCase().includes(needle) ||
        row.cells.some(
          (cell) =>
            cell.className.toLowerCase().includes(needle) ||
            (cell.cardName ?? '').toLowerCase().includes(needle),
        )
      );
    });
  }, [rows, query, onlyGaps]);

  const totalGaps = rows.reduce((sum, row) => sum + row.gaps, 0);
  const designed = cards.filter((card) => card.hasDesign && card.isActive).length;
  const totalCells = rows.reduce((sum, row) => sum + row.cells.length, 0);
  const covered = totalCells - totalGaps;
  const coverage = totalCells === 0 ? 0 : Math.round((covered / totalCells) * 100);

  /**
   * Only the classes some assessment actually examines get a column.
   *
   * A school with twenty classes and a nursery assessment would otherwise get
   * nineteen columns of nothing, and the one column that matters would be off
   * the right-hand edge.
   */
  const columns = useMemo(() => {
    const seen = new Set(filtered.flatMap((row) => row.cells.map((cell) => cell.classId)));
    return classes.filter((row) => seen.has(row.id));
  }, [filtered, classes]);

  const cellOf = (row: MappingRow, classId: string) =>
    row.cells.find((cell) => cell.classId === classId) ?? null;

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------------- Tiles */}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile
          tone="sky"
          icon={Layers}
          value={rows.length}
          label={`assessment${rows.length === 1 ? '' : 's'}`}
          hint={sessionName}
        />
        <Tile
          tone="violet"
          icon={FileText}
          value={designed}
          label="cards in use"
          hint={`${cards.length} drawn in total`}
        />
        <Tile
          tone={totalGaps > 0 ? 'destructive' : 'emerald'}
          icon={totalGaps > 0 ? CircleAlert : CircleCheck}
          value={totalGaps}
          label="class-assessments with no card"
          hint={`${covered} of ${totalCells} resolve`}
          meter={coverage}
        />
        <Tile
          tone="amber"
          icon={Sparkles}
          value={rows.filter((row) => row.pinnedCardId).length}
          label="have their own card"
          hint="Pinned, so edits stay local"
        />
      </section>

      {/* ----------------------------------------------------------- Toolbar */}
      <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <div
          className="h-[3px] w-full hidden"
          aria-hidden
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3 dark:from-primary/10">
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary-strong"
            aria-hidden
          >
            <FileText className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm leading-tight font-semibold">
              What each assessment prints
            </span>
            <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
              Worked out the same way the printer works it out — the assessment first, then the
              term, then the class.
            </span>
          </span>
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {canEdit && (
              <Button size="sm" onClick={() => setMapping('')}>
                <Plus className="size-4" aria-hidden />
                Map a card
              </Button>
            )}
            <Button asChild size="sm" variant="outline">
              <Link href="/settings/report-card">
                <Layers className="size-4" aria-hidden />
                The card gallery
              </Link>
            </Button>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <label className="relative block w-full max-w-xs">
            <span className="sr-only">Find an assessment, class or card</span>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              value={query}
              placeholder="Assessment, class or card…"
              onChange={(event) => setQuery(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </label>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            {/* A bare input, not the Radix checkbox: one inside a <label> loops
                the click and freezes the page. */}
            <input
              type="checkbox"
              checked={onlyGaps}
              onChange={(event) => setOnlyGaps(event.target.checked)}
              className="size-3.5 accent-[var(--color-primary)]"
            />
            Only the ones with a gap
          </label>

          <p className="text-xs text-muted-foreground">
            {filtered.length} of {rows.length} shown
          </p>

          <div className="ml-auto flex items-center rounded-md border border-border bg-surface/60 p-0.5">
            {(
              [
                { key: 'matrix' as const, label: 'Matrix' },
                { key: 'detail' as const, label: 'Detail' },
              ]
            ).map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setView(option.key)}
                className={cn(
                  'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                  view === option.key
                    ? 'bg-card text-foreground shadow-[var(--card-shadow)]'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------------------------------------------- The unmappable */}
      {unmappedAssessments.length > 0 && (
        <p className="flex items-start gap-2 rounded-card border border-warning/40 bg-warning/5 px-4 py-3 text-sm text-warning-strong">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {unmappedAssessments.length} assessment
            {unmappedAssessments.length === 1 ? '' : 's'} examine no class yet, so there is nothing
            to resolve a card against —{' '}
            {unmappedAssessments.map((row) => row.name).join(', ')}. Map their subjects first.
          </span>
        </p>
      )}

      {/* --------------------------------------------------------- The table */}
      {rows.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No assessments to map"
          description="A report card is chosen for each assessment, and this academic year has none yet."
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Search}
          title="Nothing matches"
          description={
            onlyGaps
              ? 'Every assessment resolves to a card. Clear the filter to see them.'
              : 'No assessment, class or card matches that.'
          }
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setQuery('');
                setOnlyGaps(false);
              }}
            >
              Clear
            </Button>
          }
        />
      ) : view === 'matrix' ? (
        /* ------------------------------------------------------- The matrix */
        <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-surface/50">
                  <th className="sticky left-0 z-10 min-w-[15rem] bg-surface/50 px-4 py-2.5 text-left text-[11px] font-semibold tracking-wide text-muted-foreground uppercase backdrop-blur">
                    Assessment
                  </th>
                  {columns.map((column) => (
                    <th
                      key={column.id}
                      className="min-w-[9rem] px-3 py-2.5 text-left text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
                    >
                      {column.name}
                    </th>
                  ))}
                  <th className="w-px px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr
                    key={row.examId}
                    className="group border-b border-border last:border-0 hover:bg-surface/40"
                  >
                    <th
                      scope="row"
                      className="sticky left-0 z-10 bg-card px-4 py-2.5 text-left font-normal group-hover:bg-surface/40"
                    >
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/exams/${row.examId}`}
                          className="text-sm font-semibold hover:underline"
                        >
                          {row.examName}
                        </Link>
                        {row.examCode && (
                          <span className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                            {row.examCode}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        {row.termName}
                        {row.gaps > 0 && (
                          <span className="font-medium text-destructive"> · {row.gaps} gap</span>
                        )}
                      </span>
                    </th>

                    {columns.map((column) => {
                      const cell = cellOf(row, column.id);
                      if (!cell) {
                        return (
                          <td
                            key={column.id}
                            /* Left, like the column's name and the card names
                               above and below it, not centred under them. */
                            className="px-3 py-2.5 text-left text-xs text-muted-foreground/40"
                            title={`${row.examName} does not examine ${column.name}`}
                          >
                            —
                          </td>
                        );
                      }
                      return (
                        <td key={column.id} className="px-3 py-2.5">
                          <button
                            type="button"
                            /* The NAME opens the design — that is what a card's
                               name means everywhere else in this app. Mapping
                               is the row's own button, on the right. */
                            onClick={() =>
                              cell.cardId ? setOpenCardId(cell.cardId) : setMapping(row.examId)
                            }
                            disabled={!cell.cardId && !canEdit}
                            title={
                              `${cell.cardName ?? 'No card'} — ${CARD_REASON_LABELS[cell.reason]}` +
                              (cell.runnersUp > 0
                                ? ` · ${cell.runnersUp} other card${cell.runnersUp === 1 ? '' : 's'} could have printed here`
                                : '')
                            }
                            className={cn(
                              'flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors',
                              cell.cardId
                                ? 'hover:bg-surface hover:underline'
                                : 'bg-destructive/5 font-medium text-destructive hover:bg-destructive/10',
                            )}
                          >
                            <span
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                REASON_DOT[cell.reason],
                              )}
                              aria-hidden
                            />
                            <span className="min-w-0 truncate">
                              {cell.cardName ?? 'No card'}
                            </span>
                            {/*
                              Another card could have printed here and lost.
                              Shown because "which card wins" is only half the
                              answer a school needs — the other half is "was
                              anything else in the running", which is what makes
                              a design that never appears explainable instead of
                              mysterious.
                            */}
                            {cell.runnersUp > 0 && (
                              <span className="ml-auto shrink-0 rounded bg-warning-subtle px-1 text-[10px] font-medium tabular-nums text-warning-strong">
                                +{cell.runnersUp}
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}

                    <td className="px-3 py-2.5 text-right">
                      {canEdit && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs opacity-0 transition-opacity group-hover:opacity-100"
                          onClick={() => setMapping(row.examId)}
                        >
                          {row.pinnedCardId ? 'Change' : 'Map'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border bg-surface/40 px-4 py-2.5 text-[11px] text-muted-foreground">
            {LEGEND.map((reason) => (
              <span key={reason} className="inline-flex items-center gap-1.5">
                <span
                  className={cn('size-1.5 shrink-0 rounded-full', REASON_DOT[reason])}
                  aria-hidden
                />
                {CARD_REASON_LABELS[reason]}
              </span>
            ))}
            <span className="ml-auto">— means the assessment does not examine that class</span>
          </div>
        </section>
      ) : (
        <div className="space-y-3">
          {filtered.map((row) => (
            <section
              key={row.examId}
              className={cn(
                'overflow-hidden rounded-card border bg-card shadow-[var(--card-shadow)]',
                row.gaps > 0 ? 'border-destructive/30' : 'border-card-border',
              )}
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/exams/${row.examId}`}
                      className="text-sm font-semibold hover:underline"
                    >
                      {row.examName}
                    </Link>
                    {row.examCode && (
                      <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        {row.examCode}
                      </span>
                    )}
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                      {row.termName}
                    </span>
                    {row.pinnedCardId && (
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200">
                        Has its own card
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {row.cells.length} class{row.cells.length === 1 ? '' : 'es'}
                    {row.gaps > 0 && (
                      <span className="font-medium text-destructive">
                        {' '}
                        · {row.gaps} with no card
                      </span>
                    )}
                  </span>
                </span>

                {canEdit && (
                  <span className="ml-auto flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" onClick={() => setMapping(row.examId)}>
                      {row.pinnedCardId ? (
                        <>
                          <Pencil className="size-4" aria-hidden />
                          Change its card
                        </>
                      ) : (
                        <>
                          <Plus className="size-4" aria-hidden />
                          Give it its own card
                        </>
                      )}
                    </Button>
                    {row.pinnedCardId && (
                      <Button asChild size="sm" variant="ghost">
                        <Link href={`/settings/report-card/${row.pinnedCardId}/design`}>
                          Open the designer
                        </Link>
                      </Button>
                    )}
                  </span>
                )}
              </div>

              <ul className="divide-y divide-border">
                {row.cells.map((cell) => (
                  <li
                    key={cell.classId}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm"
                  >
                    <span className="w-28 shrink-0 font-medium">{cell.className}</span>
                    {cell.cardId ? (
                      <button
                        type="button"
                        onClick={() => setOpenCardId(cell.cardId)}
                        className="min-w-0 truncate text-left hover:underline"
                      >
                        {cell.cardName}
                      </button>
                    ) : (
                      <span className="text-destructive">No card resolves — this prints blank</span>
                    )}
                    <span
                      className={cn(
                        'ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset',
                        REASON_TONE[cell.reason],
                      )}
                    >
                      {CARD_REASON_LABELS[cell.reason]}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      {/* ------------------------------------------------- The card gallery */}
      <CardList cards={cards} onOpen={setOpenCardId} />

      <CardPanel
        key={openCardId ?? 'none'}
        card={cards.find((row) => row.id === openCardId) ?? null}
        onClose={() => setOpenCardId(null)}
        canEdit={canEdit}
      />

      <MapDialog
        key={mapping ?? 'closed'}
        open={mapping !== null}
        presetExamId={mapping || null}
        terms={terms}
        classes={classes}
        cards={cards}
        onClose={() => setMapping(null)}
      />
    </div>
  );
}

/**
 * Mapping a card — the two levels, in the order a school thinks in.
 *
 * ── One assessment resolves to exactly one card ──────────────────────────
 * Which one is decided by the level it was drawn at. A school with a common
 * Term 1 paper draws ONE term card and every assessment under that term prints
 * it. A school whose PT1 slip differs from its Half Yearly draws them at
 * assessment level, and each pins its own — an assessment card out-scores the
 * term card (4 against 2) for that assessment and changes nothing for its
 * siblings.
 *
 * So the dialog asks the level first, then the term, and only then the
 * assessments — which are the ones filed under the terms just chosen, because
 * "PT1" means nothing until you know which term's PT1.
 */
/*
  Exported because the mapping BOARD (report-card-mapping-board.tsx) asks the
  same question this screen does — "give these assessments a card" — and there
  is exactly one right way to answer it: the level, then the terms, then the
  assessments under them. A second copy of that dialog is a second place for the
  term/assessment scoring to drift out of step with `resolveCard`.
*/
export function MapDialog({
  open,
  onClose,
  terms,
  classes,
  cards,
  presetExamId,
}: {
  open: boolean;
  onClose: () => void;
  terms: MappingTerm[];
  classes: { id: string; name: string }[];
  cards: MappingCard[];
  /** Opened from one assessment's row — that one starts ticked. */
  presetExamId: string | null;
}) {
  const router = useRouter();
  const [pending, startAction] = useTransition();

  const presetTerm = terms.find((term) =>
    term.assessments.some((row) => row.id === presetExamId),
  );

  const [level, setLevel] = useState<'term' | 'assessment'>(
    presetExamId ? 'assessment' : 'term',
  );
  const [sourceId, setSourceId] = useState('');
  const [termIds, setTermIds] = useState<string[]>(presetTerm ? [presetTerm.id] : []);
  const [examIds, setExamIds] = useState<string[]>(presetExamId ? [presetExamId] : []);
  const [classIds, setClassIds] = useState<string[]>([]);

  /** Only the assessments under the chosen terms — the whole point of asking. */
  const offered = useMemo(
    () =>
      terms
        .filter((term) => termIds.includes(term.id))
        .flatMap((term) =>
          term.assessments.map((row) => ({ ...row, termName: term.name })),
        ),
    [terms, termIds],
  );

  // Ticking a term off must untick anything under it, or the payload carries
  // assessments the reader can no longer see.
  const liveExamIds = examIds.filter((id) => offered.some((row) => row.id === id));

  const sources = cards.filter((card) => card.hasDesign);
  const source = sources.find((card) => card.id === sourceId) ?? null;

  const targets =
    level === 'term'
      ? terms.filter((term) => termIds.includes(term.id) && !term.hasTermCard).length
      : offered.filter((row) => liveExamIds.includes(row.id) && !row.hasOwnCard).length;

  const skipping =
    level === 'term'
      ? terms.filter((term) => termIds.includes(term.id) && term.hasTermCard).length
      : offered.filter((row) => liveExamIds.includes(row.id) && row.hasOwnCard).length;

  const problem =
    level === 'term' && termIds.length === 0
      ? 'Pick at least one term.'
      : level === 'assessment' && liveExamIds.length === 0
        ? termIds.length === 0
          ? 'Pick a term first — its assessments appear here.'
          : 'Pick at least one assessment.'
        : targets === 0
          ? 'Everything picked already has a card of its own.'
          : null;

  const toggle = (setter: (fn: (was: string[]) => string[]) => void, id: string) =>
    setter((was) => (was.includes(id) ? was.filter((other) => other !== id) : [...was, id]));

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {/* `sm:max-w-2xl`, not a bare `max-w-2xl`: DialogContent's own base class
          is `sm:max-w-lg`, and an unprefixed utility loses to it at every width
          above the `sm` breakpoint. */}
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Map a report card</DialogTitle>
          <DialogDescription>
            One assessment prints exactly one card. Draw it once for a whole term, or give named
            assessments their own — the design is always copied, so the card you start from keeps
            serving everything it serves today.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* ------------------------------------------------------- Level */}
          <Field label="What is this card for">
            <div className="grid gap-2 sm:grid-cols-2">
              {(
                [
                  {
                    key: 'term' as const,
                    title: 'A whole term',
                    hint: 'Everything taken in that term prints it, which is the usual case.',
                  },
                  {
                    key: 'assessment' as const,
                    title: 'Named assessments',
                    hint: 'Each gets its own, and out-scores the term card for itself alone.',
                  },
                ]
              ).map((option) => (
                <button
                  key={option.key}
                  type="button"
                  onClick={() => setLevel(option.key)}
                  className={cn(
                    'rounded-lg border p-3 text-left transition-colors',
                    level === option.key
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:bg-surface/60',
                  )}
                >
                  <span className="block text-sm font-medium">{option.title}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{option.hint}</span>
                </button>
              ))}
            </div>
          </Field>

          {/* -------------------------------------------------------- Terms */}
          <Field
            label={level === 'term' ? 'Which terms' : 'Which terms do they sit in'}
            hint={
              level === 'assessment'
                ? 'The assessments below are the ones filed under the terms you tick.'
                : undefined
            }
          >
            <div className="flex flex-wrap gap-1.5">
              {terms.map((term) => {
                const on = termIds.includes(term.id);
                const blocked = level === 'term' && term.hasTermCard;
                return (
                  <button
                    key={term.id}
                    type="button"
                    onClick={() => toggle(setTermIds, term.id)}
                    title={blocked ? 'This term already has a card of its own' : undefined}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors',
                      on
                        ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                        : 'border-border text-muted-foreground hover:bg-surface',
                      blocked && on && 'border-warning/50 bg-warning/10 text-warning-strong',
                    )}
                  >
                    {term.name}
                    {term.isActive ? '' : ' · closed'}
                    {blocked && <span className="opacity-70">has one</span>}
                  </button>
                );
              })}
            </div>
          </Field>

          {/* -------------------------------------------------- Assessments */}
          {level === 'assessment' && (
            <Field label="Which assessments">
              {offered.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
                  Tick a term above and everything sat under it appears here.
                </p>
              ) : (
                <div className="grid max-h-44 gap-1 overflow-y-auto sm:grid-cols-2">
                  {offered.map((row) => (
                    <label
                      key={row.id}
                      className={cn(
                        'flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-surface',
                        row.hasOwnCard && 'opacity-60',
                      )}
                      title={row.hasOwnCard ? 'Already has its own card — it will be left alone' : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={liveExamIds.includes(row.id)}
                        onChange={() => toggle(setExamIds, row.id)}
                        className="size-3.5 accent-[var(--color-primary)]"
                      />
                      <span className="flex-1 truncate">{row.name}</span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {row.hasOwnCard ? 'has one' : row.termName}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </Field>
          )}

          {/* ------------------------------------------------------ Classes */}
          <Field
            label="Which classes"
            hint="Tick none and it serves every class, which is what an unmapped card has always meant."
          >
            <div className="grid max-h-32 gap-1 overflow-y-auto sm:grid-cols-3 2xl:grid-fill-3">
              {classes.map((row) => (
                <label
                  key={row.id}
                  className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-surface"
                >
                  <input
                    type="checkbox"
                    checked={classIds.includes(row.id)}
                    onChange={() => toggle(setClassIds, row.id)}
                    className="size-3.5 accent-[var(--color-primary)]"
                  />
                  <span className="truncate">{row.name}</span>
                </label>
              ))}
            </div>
          </Field>

          {/* ------------------------------------------------------- Source */}
          <Field label="Start from">
            <select
              value={sourceId}
              onChange={(event) => setSourceId(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <option value="">The standard layout</option>
              {sources.map((card) => (
                <option key={card.id} value={card.id}>
                  {card.name}
                  {card.examId ? ' · pinned to an assessment' : card.termId ? ' · a term card' : ''}
                  {card.isActive ? '' : ' · switched off'}
                </option>
              ))}
            </select>
            {source && !source.isBlockBuilt && (
              <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">
                That card&apos;s markup was written by hand, so the copy is too — the block designer
                cannot open it.
              </span>
            )}
          </Field>
        </div>

        <DialogFooter className="items-center">
          <p className="mr-auto text-xs text-muted-foreground">
            {problem ? (
              <span className="font-medium text-destructive">{problem}</span>
            ) : (
              <>
                {targets} card{targets === 1 ? '' : 's'} will be created
                {skipping > 0 && ` · ${skipping} left alone`}
              </>
            )}
          </p>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || Boolean(problem)}
            onClick={() =>
              startAction(() =>
                void (async () => {
                  const result = await mapReportCardAcrossAssessments({
                    level,
                    source_template_id: sourceId,
                    term_ids: level === 'term' ? termIds : [],
                    exam_ids: level === 'assessment' ? liveExamIds : [],
                    class_ids: classIds,
                  });
                  const done = toastResult(
                    result,
                    result.ok
                      ? `${result.data.created} card(s) created${
                          result.data.skipped.length > 0
                            ? `; ${result.data.skipped.join(', ')} already had one`
                            : ''
                        }.`
                      : 'Mapped.',
                  );
                  if (!done) return;
                  onClose();
                  router.refresh();
                })(),
              )
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            <Copy className="size-4" aria-hidden />
            Create and map
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted-foreground">{label}</p>
      {children}
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Every report card the school has drawn, and what each one claims.
 *
 * The matrix above answers "what does this assessment print?". This is the
 * other half of the same question — "what is this card for?" — and until now it
 * was spread across a gallery that showed the design and a mapping dialog that
 * showed the claim. Name, level, classes and whether it is actually winning
 * anything, on one line each.
 */
function CardList({
  cards,
  onOpen,
}: {
  cards: MappingCard[];
  onOpen: (id: string) => void;
}) {
  if (cards.length === 0) return null;

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface/40 px-4 py-2.5">
        <span className="text-sm font-semibold">The cards themselves</span>
        <span className="text-xs text-muted-foreground">
          {cards.length} drawn · click a name to open it
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-[11px] tracking-wide text-muted-foreground uppercase">
              <th className="px-4 py-2 text-left font-semibold">Card</th>
              <th className="px-3 py-2 text-left font-semibold">Term</th>
              <th className="px-3 py-2 text-left font-semibold">Assessment</th>
              <th className="px-3 py-2 text-left font-semibold">Classes</th>
              <th className="px-3 py-2 text-left font-semibold">In use</th>
              <th className="w-px px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {cards.map((card) => (
              <tr key={card.id} className="group border-b border-border last:border-0 hover:bg-surface/40">
                <td className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => onOpen(card.id)}
                    className="text-left text-sm font-medium hover:underline"
                  >
                    {card.name}
                  </button>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    {!card.isActive && (
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        Switched off
                      </span>
                    )}
                    {!card.hasDesign && (
                      <span className="rounded-full bg-destructive/10 px-1.5 py-0.5 text-[10px] font-medium text-destructive">
                        Nothing drawn
                      </span>
                    )}
                    {!card.isBlockBuilt && card.hasDesign && (
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        Hand-authored
                      </span>
                    )}
                  </span>
                </td>

                {/* Term and assessment are separate columns, not one "level":
                    an assessment card carries BOTH — `attachReportCardToExam`
                    pins it to the exam and to that exam's term — and collapsing
                    them hid which term an assessment card was filed under. */}
                <td className="px-3 py-2.5">
                  {card.termName ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-500/20 dark:text-violet-200">
                      <span className="size-1.5 rounded-full bg-violet-500" aria-hidden />
                      {card.termName}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground italic">Any term</span>
                  )}
                </td>

                <td className="px-3 py-2.5">
                  {card.examName ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200">
                      <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
                      {card.examName}
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground italic">
                      {card.termName ? 'The whole term' : 'Any assessment'}
                    </span>
                  )}
                </td>

                <td className="px-3 py-2.5">
                  {card.classNames.length === 0 ? (
                    <span className="text-xs text-muted-foreground italic">Every class</span>
                  ) : (
                    <span className="flex flex-wrap gap-1">
                      {card.classNames.slice(0, 4).map((name) => (
                        <span
                          key={name}
                          className="rounded-full border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-200"
                        >
                          {name}
                        </span>
                      ))}
                      {card.classNames.length > 4 && (
                        <span className="text-[10px] text-muted-foreground">
                          +{card.classNames.length - 4}
                        </span>
                      )}
                    </span>
                  )}
                </td>

                <td className="px-3 py-2.5 text-xs tabular-nums">
                  {card.inUse > 0 ? (
                    <span className="text-foreground">
                      {card.inUse} class-assessment{card.inUse === 1 ? '' : 's'}
                    </span>
                  ) : (
                    <span className="text-muted-foreground italic">Nothing</span>
                  )}
                </td>

                <td className="px-3 py-2.5 text-right">
                  <Button
                    asChild
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs opacity-0 transition-opacity group-hover:opacity-100"
                  >
                    <Link href={`/settings/report-card/${card.id}/design`}>Design</Link>
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** One card, and every door it has — the panel a name click opens. */
function CardPanel({
  card,
  onClose,
  canEdit,
}: {
  card: MappingCard | null;
  onClose: () => void;
  canEdit: boolean;
}) {
  if (!card) return null;

  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {/* `sm:max-w-lg`, not a bare `max-w-lg`: SheetContent's base is
          `sm:max-w-sm` and an unprefixed utility loses to it. */}
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-lg">
        <SheetHeader className="px-5 py-4">
          <SheetTitle className="pr-8 text-lg">{card.name}</SheetTitle>
          <SheetDescription>
            {card.examName
              ? `Pinned to ${card.examName} — it prints for that assessment alone.`
              : card.termName
                ? `Drawn for ${card.termName} — everything sat in that term prints it.`
                : 'Serves any assessment that has nothing more specific.'}
          </SheetDescription>
        </SheetHeader>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-b border-border px-5 py-4">
          <Fact label="Level">
            {card.examName ? 'One assessment' : card.termName ? 'A whole term' : 'General'}
          </Fact>
          <Fact label="In use">
            {card.inUse > 0
              ? `${card.inUse} class-assessment${card.inUse === 1 ? '' : 's'}`
              : 'Nothing resolves to it'}
          </Fact>
          <Fact label="State">
            {!card.hasDesign
              ? 'Nothing drawn yet'
              : card.isActive
                ? card.isBlockBuilt
                  ? 'Built with blocks'
                  : 'Hand-authored markup'
                : 'Switched off'}
          </Fact>
          <Fact label="Classes" className="col-span-2">
            {card.classNames.length === 0 ? (
              <span className="italic">Every class</span>
            ) : (
              <span className="flex flex-wrap gap-1">
                {card.classNames.map((name) => (
                  <span
                    key={name}
                    className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-200"
                  >
                    {name}
                  </span>
                ))}
              </span>
            )}
          </Fact>
        </dl>

        <div className="flex flex-wrap gap-2 px-5 py-4">
          {canEdit && card.isBlockBuilt && (
            <Button asChild size="sm">
              <Link href={`/settings/report-card/${card.id}/design`}>
                <Pencil className="size-4" aria-hidden />
                Open the designer
              </Link>
            </Button>
          )}
          <Button asChild size="sm" variant="outline">
            <Link href={`/settings/report-card/${card.id}`}>
              <Settings2 className="size-4" aria-hidden />
              Its settings and markup
            </Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href="/settings/report-card">
              <Users className="size-4" aria-hidden />
              Class mapping
            </Link>
          </Button>
        </div>

        {!card.isBlockBuilt && card.hasDesign && (
          <p className="mx-5 mb-5 rounded-lg border border-border bg-surface/60 px-3 py-2.5 text-xs text-muted-foreground">
            This card&apos;s markup was written by hand, so the block designer cannot open it —
            edit it on its settings page instead.
          </p>
        )}
      </SheetContent>
    </Sheet>
  );
}

function Fact({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

const TILE_TONES = {
  sky: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200',
  violet: 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
  amber: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
  emerald: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
  destructive: 'bg-destructive/10 text-destructive',
} as const;

function Tile({
  icon: Icon,
  tone,
  value,
  label,
  hint,
  meter,
}: {
  icon: typeof FileText;
  tone: keyof typeof TILE_TONES;
  value: number;
  label: string;
  hint: string;
  /** 0–100. Draws a rule under the figure — coverage reads better as a bar. */
  meter?: number;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-card border border-card-border bg-gradient-to-br from-card to-surface/40 px-4 py-3 shadow-[var(--card-shadow)]">
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-lg',
          TILE_TONES[tone],
        )}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0">
        <span className="block text-xl leading-none font-semibold tabular-nums">{value}</span>
        <span className="mt-1 block truncate text-xs font-medium">{label}</span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{hint}</span>
        {meter !== undefined && (
          <span className="mt-1.5 block h-1 w-full overflow-hidden rounded-full bg-muted">
            <span
              className={cn(
                'block h-full rounded-full transition-[width]',
                meter === 100 ? 'bg-emerald-500' : meter >= 60 ? 'bg-amber-500' : 'bg-destructive',
              )}
              style={{ width: `${meter}%` }}
            />
          </span>
        )}
      </span>
    </div>
  );
}
