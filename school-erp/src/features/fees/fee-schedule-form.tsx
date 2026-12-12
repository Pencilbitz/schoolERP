'use client';

import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  Plus,
  TriangleAlert,
  Wand2,
  X,
} from '@/components/icon-set';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type ComponentProps } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { saveFeeSchedule } from '@/features/fees/actions';
import {
  INSTALLMENT_PATTERNS,
  describeCoverage,
  planInstallments,
  reviewInstallments,
  summarisePlan,
  type PatternKey,
} from '@/features/fees/installment-plan';
import { feeScheduleSchema, type FeeScheduleInput } from '@/features/fees/schema';
import {
  LedgerCell,
  LedgerFigures,
  LedgerFooter,
  LedgerNote,
  LedgerRow,
  LedgerSheet,
  LedgerStack,
  LedgerText,
  LedgerTextArea,
  LedgerToggle,
} from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

import { ClassMapPicker, type ClassOption } from './class-map-picker';

export interface InstallmentDefaults {
  id?: string;
  seq: number;
  name: string;
  due_start_date: string;
  due_end_date: string;
  period_start_date: string;
  period_end_date: string;
}

/**
 * The register's column geometry, stated once so the heading strip and every
 * row are laid on the same grid rather than on two that agree by luck.
 *
 * Seven columns from `lg` up: position, name, the due pair, the period pair,
 * and the row's own controls. Below `lg` the grid is dropped entirely and each
 * instalment becomes a labelled block — see the layout note on the register.
 */
const REGISTER_GRID =
  'lg:grid lg:grid-cols-[2.5rem_minmax(7rem,1.25fr)_repeat(4,minmax(6.5rem,1fr))_5.5rem] lg:items-start lg:gap-x-3';

/** Where the period pair begins — ruled off, because it answers a different question. */
const PERIOD_EDGE = 'lg:border-l lg:border-dashed lg:border-border lg:pl-3';

/**
 * The schedule editor.
 *
 * ── The order of the screen ────────────────────────────────────────────────
 * Band, the plan's name, the instalment register, then the class map.
 *
 * It used to run name → class map → register, and on a 1440×900 laptop that
 * put everything above the fold: three fields and a grid of seven checkboxes.
 * Not one instalment. Not one date. On a screen whose own subtitle is "an
 * instalment plan: when each part falls due", a reader had to scroll past the
 * secondary decision to reach the subject — and the class map is a decision
 * taken once and revisited yearly, while the dates are what the screen exists
 * to be opened for. The register now meets the fold; the map follows it.
 *
 * ── The band ───────────────────────────────────────────────────────────────
 * Four readings of the plan, live off the form rather than off the server. See
 * the note on `band` below for what each one is answering and why a schedule
 * with no class ticked could previously be diagnosed only from the list screen
 * one click away.
 *
 * ── The instalment register ────────────────────────────────────────────────
 * The instalment table is the whole point of this screen, so it is a register
 * and not a stack of cards: the question a reader is answering is "do these
 * dates run in order and cover the year", and that is read down a column. Four
 * dates on separate cards makes it a memory exercise.
 *
 * It used to be a `<table>` with a 54rem floor, which meant that on any laptop
 * the last two columns — the period pair — sat off the right edge, and the one
 * thing the layout existed to make comparable was the one thing you had to
 * scroll to see. It is now a CSS grid that collapses: seven ruled columns from
 * `lg`, and below that each line becomes a labelled block with its dates in
 * two pairs. No horizontal scroll at any width.
 *
 * The two date pairs are held apart under their own headings, and ruled apart
 * in the row, because they are not the same question. The first is what a
 * parent sees — when the money becomes due and when it becomes late. The
 * second is what the instalment covers, and is what pro rata is computed over
 * for a student who joins mid-year. An instalment covering July to September
 * can be due in June.
 *
 * ── Why the patterns are here ──────────────────────────────────────────────
 * A monthly plan is twelve lines of four dates: forty-eight date pickers,
 * filled by hand, in order, without skipping February. Nobody does that twice.
 * The pattern buttons lay the selected academic year out under the chosen
 * rhythm and leave every field editable — a starting point, not a rule.
 *
 * ── Why the review is advisory ─────────────────────────────────────────────
 * A gap between two instalments is a fortnight nobody is billed for, and it is
 * invisible in a column of dates. It is printed against the row that opens the
 * gap. It does not block the save, because a school billing in overlapping
 * windows is doing something unusual rather than something impossible; the
 * schema still refuses what is actually incoherent.
 */
export function FeeScheduleForm({
  scheduleId,
  defaults,
  classes,
  sessionId,
  sessionName,
  sessionStart,
  sessionEnd,
  mappedClassIds,
  pricedInstallmentIds,
  collectedByInstallment,
  canEdit,
  installments,
}: {
  scheduleId: string | null;
  defaults: { name: string; description: string; is_active: boolean };
  classes: ClassOption[];
  sessionId: string;
  sessionName: string | null;
  sessionStart: string | null;
  sessionEnd: string | null;
  mappedClassIds: string[];
  /** Instalments a structure already prices — the database refuses to drop these. */
  pricedInstallmentIds: string[];
  /** Instalment id → what has already been received against it. See 0273. */
  collectedByInstallment: Record<string, { amount: number; receipts: number }>;
  canEdit: boolean;
  installments: InstallmentDefaults[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [replacing, setReplacing] = useState<PatternKey | null>(null);
  /** The save held back while the due-date move is confirmed. */
  const [moveConfirm, setMoveConfirm] = useState<FeeScheduleInput | null>(null);
  const [moveReason, setMoveReason] = useState('');

  const form = useForm<FeeScheduleInput>({
    resolver: zodResolver(feeScheduleSchema),
    defaultValues: {
      academic_session_id: sessionId,
      class_ids: mappedClassIds,
      name: defaults.name,
      description: defaults.description,
      is_active: defaults.is_active,
      installments,
    },
  });

  const rows = useFieldArray({ control: form.control, name: 'installments' });
  const priced = useMemo(() => new Set(pricedInstallmentIds), [pricedInstallmentIds]);

  /**
   * The saved lines that have already settled money.
   *
   * Held apart from `priced` because the two refusals have different causes and
   * different consequences — see the row below. A line can easily be both, and
   * on a school that has started collecting most of them will be.
   */
  const collectedIds = useMemo(
    () =>
      new Set(
        Object.entries(collectedByInstallment)
          .filter(([, taken]) => taken.receipts > 0)
          .map(([installmentId]) => installmentId),
      ),
    [collectedByInstallment],
  );

  /**
   * The due pair each saved line arrived with.
   *
   * Held apart from the form's own defaults because `reset` and the pattern
   * buttons both rewrite those, and this has to keep meaning "what is currently
   * in the database" for as long as the screen is open — it is what every
   * comparison below is against.
   */
  const savedDue = useMemo(
    () =>
      new Map(
        installments
          .filter((row) => row.id)
          .map((row) => [row.id as string, { start: row.due_start_date, end: row.due_end_date }]),
      ),
    [installments],
  );

  /**
   * The rows as they stand in the inputs.
   *
   * Watched rather than read off `rows.fields`, for two reasons. `fields` holds
   * the values the array was seeded with and not what has since been typed, so
   * a review built on it reviews the wrong plan; and `useFieldArray` overwrites
   * each entry's `id` with a key of its own, which means the instalment's real
   * id — the one a structure's price points at — only survives here.
   */
  const watched = useWatch({ control: form.control, name: 'installments' });
  const live = useMemo(() => (watched ?? []) as InstallmentDefaults[], [watched]);

  const lines = useMemo(
    () =>
      live.map((row) => ({
        id: row?.id,
        name: row?.name ?? '',
        due_start_date: row?.due_start_date ?? '',
        due_end_date: row?.due_end_date ?? '',
        period_start_date: row?.period_start_date ?? '',
        period_end_date: row?.period_end_date ?? '',
      })),
    [live],
  );

  const seqs = useMemo(
    () => live.map((row) => Number(row?.seq)).filter((value) => Number.isFinite(value)),
    [live],
  );

  const issues = useMemo(() => reviewInstallments(lines), [lines]);
  const issueByRow = useMemo(
    () => new Map(issues.map((issue) => [issue.index, issue.message])),
    [issues],
  );
  const coverage = useMemo(
    () => describeCoverage(lines, sessionStart, sessionEnd),
    [lines, sessionStart, sessionEnd],
  );

  /**
   * The classes as they stand in the picker.
   *
   * Watched, not read off `mappedClassIds`, for the same reason the register is
   * watched: the band above has to restate itself as the ticks change, and a
   * band reporting what was in the database when the page opened would tell a
   * reader who has just ticked seven classes that the plan still reaches none.
   */
  const mapped = useWatch({ control: form.control, name: 'class_ids' });
  const mappedCount = Array.isArray(mapped) ? mapped.length : 0;

  const summary = useMemo(
    () => summarisePlan(lines, sessionStart, sessionEnd),
    [lines, sessionStart, sessionEnd],
  );

  /**
   * What the whole plan has already taken, across every line.
   *
   * Off the saved rows rather than the watched ones: money is attached to the
   * instalment in the database, and a line the editor has just added has by
   * definition settled nothing. The figure is what tells a bursar, before they
   * touch a date, whether this plan is still theirs to restructure.
   */
  const settled = useMemo(() => {
    const entries = Object.values(collectedByInstallment).filter((entry) => entry.receipts > 0);
    return {
      amount: entries.reduce((total, entry) => total + entry.amount, 0),
      receipts: entries.reduce((total, entry) => total + entry.receipts, 0),
      lines: entries.length,
    };
  }, [collectedByInstallment]);

  /**
   * The lines whose due dates are about to move, and what that means.
   *
   * A due date is what the family was told, what the challan printed and what
   * every screen means by "overdue" — so moving one is not the same class of
   * edit as renaming an instalment or adjusting the period it covers, and the
   * screen should not treat it as though it were. Each entry carries the money
   * already taken against the line, which is the difference between correcting
   * a date nobody has been billed on and changing the terms under which
   * families have already paid.
   *
   * A line the editor has since dropped is not here: its dates are not moving,
   * it is going, and the removal is its own confirmation.
   */
  const moving = useMemo(
    () =>
      lines.flatMap((line, index) => {
        if (!line.id) return [];
        const before = savedDue.get(line.id);
        if (!before) return [];
        if (before.start === line.due_start_date && before.end === line.due_end_date) return [];
        if (!line.due_start_date || !line.due_end_date) return [];

        const taken = collectedByInstallment[line.id];
        return [
          {
            index,
            id: line.id,
            name: line.name || `Instalment ${index + 1}`,
            before,
            after: { start: line.due_start_date, end: line.due_end_date },
            collected: taken ?? { amount: 0, receipts: 0 },
          },
        ];
      }),
    [lines, savedDue, collectedByInstallment],
  );

  const movingByRow = useMemo(() => new Map(moving.map((entry) => [entry.index, entry])), [moving]);
  const afterCollection = useMemo(
    () => moving.filter((entry) => entry.collected.receipts > 0),
    [moving],
  );

  const canGenerate = Boolean(sessionStart && sessionEnd);

  /**
   * The array's own errors — "a schedule needs at least one instalment", "two
   * instalments share a position".
   *
   * Rendered explicitly because nothing else can. Those refinements resolve to
   * the `installments` path itself rather than to any field under it, so with
   * only the per-cell `FormMessage`s on screen a submit with no rows failed
   * silently: the button stopped, and the page said nothing about why.
   */
  const arrayError = form.formState.errors.installments as
    | { message?: string; root?: { message?: string } }
    | undefined;
  const rootMessage =
    (typeof arrayError?.message === 'string' ? arrayError.message : undefined) ??
    arrayError?.root?.message;

  function applyPattern(key: PatternKey) {
    const planned = planInstallments(key, sessionStart, sessionEnd);
    if (planned.length === 0) return;
    // `replace` rather than a remove-then-append pair: the ids on the existing
    // rows are what tie an edit to the instalment a structure is priced
    // against, and a pattern is a fresh plan, so they are meant to go.
    rows.replace(planned);
    form.clearErrors('installments');
  }

  function requestPattern(key: PatternKey) {
    if (rows.fields.length === 0) applyPattern(key);
    else setReplacing(key);
  }

  function addRow() {
    // One past the highest position in play, not one past the count. After a
    // removal those two disagree — three lines minus the middle one leaves
    // positions 1 and 3, and appending "3" collides with a position that is
    // still on the screen. The schema refuses a duplicate by design; the
    // editor should not be the thing creating one.
    const nextSeq = lines.length === 0 ? 1 : Math.max(...seqs, lines.length) + 1;
    rows.append({
      seq: nextSeq,
      name: `Instalment ${rows.fields.length + 1}`,
      due_start_date: '',
      due_end_date: '',
      period_start_date: '',
      period_end_date: '',
    });
  }

  function save(values: FeeScheduleInput) {
    startTransition(async () => {
      const result = await saveFeeSchedule(scheduleId, values);
      if (handleActionResult(form, result, { successMessage: 'Fee schedule saved.' })) {
        setMoveConfirm(null);
        router.push('/fees/schedules');
        router.refresh();
      }
    });
  }

  /**
   * A save that moves a due date stops here first.
   *
   * Not a warning that can be read past — the values are held and the save is
   * not sent until somebody has seen which dates are moving and, where money
   * has already come in against them, that it has. The reason typed here is
   * recorded against every line that moved (0273); it is optional, because a
   * date corrected ten minutes after it was typed needs no explanation and
   * demanding one teaches people to type a full stop.
   *
   * Everything else about the plan — a rename, a class map, a new instalment —
   * saves without interruption. The gate is on the one edit that changes what a
   * family already owes.
   */
  function onSubmit(values: FeeScheduleInput) {
    if (moving.length > 0) {
      setMoveConfirm(values);
      return;
    }
    save(values);
  }

  const replacingPattern = INSTALLMENT_PATTERNS.find((pattern) => pattern.key === replacing);

  /**
   * What the padlocks down the right of the register mean, in a sentence.
   *
   * The two causes are counted apart because they are different facts about the
   * school, not two spellings of "locked": priced means a structure has put a
   * price on this line, collected means a family has paid it. A bursar deciding
   * whether to restructure the year needs to know which of those they are
   * looking at, and the padlock alone cannot say.
   */
  const lockNote = useMemo(() => {
    const savedIds = installments.map((row) => row.id).filter(Boolean) as string[];
    const takenCount = savedIds.filter((id) => collectedIds.has(id)).length;
    const pricedOnly = savedIds.filter((id) => priced.has(id) && !collectedIds.has(id)).length;

    const parts: string[] = [];
    if (pricedOnly > 0) parts.push(`${formatNumber(pricedOnly)} priced by a structure`);
    if (takenCount > 0) parts.push(`${formatNumber(takenCount)} already collected against`);
    if (parts.length === 0) return null;

    const total = pricedOnly + takenCount;
    return `${parts.join(' · ')} — ${total === 1 ? 'that line cannot' : 'those lines cannot'} be removed.`;
  }, [installments, priced, collectedIds]);

  /**
   * The band under the title — the plan restated as four readings.
   *
   * ── Why the editor needed one ──────────────────────────────────────────────
   * Everything a person opens this screen to check was, until now, something
   * they had to assemble themselves. How many instalments: count the rows. What
   * they cover: a line of 11px grey type at the bottom right of the register,
   * below the fold on every laptop. Which classes it reaches: count the ticks in
   * a grid of seven. Whether it is safe to change: hover a padlock.
   *
   * None of those is a hard question. The cost is that a plan reaching NO class
   * — inert, priced against nothing, which is the state both plans in this
   * school are in — looked identical to a plan covering the year, and the
   * schedules list was the only screen that said so. Opening the plan to fix it
   * took the warning away.
   *
   * ── Why it is live rather than rendered on the server ──────────────────────
   * Because its whole value is in the beat after a change. Clicking Monthly
   * restates the count and the span instantly; ticking Select all turns the
   * class figure from amber to plain. Computed on the server it would report the
   * plan as it was when the page opened, and would be wrong for as long as
   * somebody was editing — which is the entire time this screen is on a screen.
   */
  const band: ComponentProps<typeof LedgerFigures>['items'] = useMemo(() => {
    const savedIds = installments.map((row) => row.id).filter(Boolean) as string[];
    const lockedCount = savedIds.filter((id) => priced.has(id) || collectedIds.has(id)).length;

    /**
     * A plan being created has not yet failed to do anything.
     *
     * Every amber state below is a report on a plan a school is billing on: no
     * class ticked means nobody is billed, no line means nothing is priced.
     * Both are the ordinary first second of `/fees/schedules/new`, and painting
     * them amber there turns the band from a reading into a scolding before a
     * single field has been filled. The hints still say what is needed — that
     * is guidance — but nothing is coloured until the plan exists.
     */
    const saved = scheduleId !== null;

    return [
      {
        label: 'Instalments',
        value: formatNumber(rows.fields.length),
        hint:
          rows.fields.length === 0
            ? 'A plan needs at least one line.'
            : lockedCount === 0
              ? 'None is priced yet — all still free to change.'
              : lockedCount === rows.fields.length
                ? 'None of them can be removed.'
                : `${formatNumber(lockedCount)} of them cannot be removed.`,
        tone: saved && rows.fields.length === 0 ? 'warning' : 'default',
      },
      {
        label: 'Covers',
        value: summary.span ? `${formatNumber(summary.months)} mo` : '—',
        hint: summary.span
          ? `${formatDate(summary.span.first)} – ${formatDate(summary.span.last)}`
          : 'Nothing is billed until a line has dates.',
        // `fills` is null when the year has no dates of its own — not a hole in
        // the plan, and not something to paint amber on the plan's account.
        tone: summary.fills === false ? 'warning' : 'default',
      },
      {
        label: 'Classes',
        value: `${formatNumber(mappedCount)} / ${formatNumber(classes.length)}`,
        hint:
          classes.length === 0
            ? 'This session has no classes yet.'
            : mappedCount === 0
              ? 'It reaches nobody.'
              : mappedCount === classes.length
                ? 'Every class in the year.'
                : `${formatNumber(classes.length - mappedCount)} left off.`,
        tone: saved && classes.length > 0 && mappedCount === 0 ? 'warning' : 'default',
      },
      {
        label: 'Collected',
        value: formatCurrency(settled.amount),
        hint:
          settled.receipts === 0
            ? 'Nothing taken — every date is still free to move.'
            : `${formatNumber(settled.receipts)} ${settled.receipts === 1 ? 'receipt' : 'receipts'} on ${formatNumber(settled.lines)} ${settled.lines === 1 ? 'instalment' : 'instalments'}.`,
        tone: settled.receipts > 0 ? 'success' : 'default',
      },
    ];
  }, [
    scheduleId,
    installments,
    priced,
    collectedIds,
    rows.fields.length,
    summary,
    mappedCount,
    classes.length,
    settled,
  ]);

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <LedgerStack>
          <LedgerFigures items={band} />

          <LedgerSheet caption="The plan">
            <LedgerText
              control={form.control}
              name="name"
              label="Schedule name"
              hint="What the structure screen offers this plan under, such as Quarterly or Monthly (Transport)."
              placeholder="Academic Schedule"
              required
              disabled={!canEdit}
            />
            <LedgerToggle
              control={form.control}
              name="is_active"
              label="Active"
              hint="A retired plan stays on the structures already priced against it. It is only kept out of new ones."
              disabled={!canEdit}
              states={{ on: 'Active', off: 'Retired' }}
            />
            <LedgerTextArea
              control={form.control}
              name="description"
              label="Description"
              hint="Optional. A note for whoever prices against this next April."
              disabled={!canEdit}
            />
          </LedgerSheet>

          <LedgerSheet
            caption="Instalments"
            note="When each part becomes due, when it becomes overdue, and what period it covers."
            aside={
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                {rows.fields.length} {rows.fields.length === 1 ? 'line' : 'lines'}
              </span>
            }
          >
            {/* ── The patterns ────────────────────────────────────────────
                Above the register rather than under it: on an empty schedule
                this is the first thing to reach for, and asking somebody to
                scroll past the thing they are about to replace to find the
                button that fills it in is the wrong order. */}
            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 px-5 py-3.5">
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <Wand2 className="size-4 text-muted-foreground" aria-hidden />
                  {rows.fields.length === 0 ? 'Start from a pattern' : 'Replace with a pattern'}
                </span>
                {canGenerate ? (
                  <>
                    <span className="flex flex-wrap gap-1.5">
                      {INSTALLMENT_PATTERNS.map((pattern) => (
                        <Button
                          key={pattern.key}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => requestPattern(pattern.key)}
                          title={pattern.note}
                        >
                          {pattern.label}
                        </Button>
                      ))}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Laid over {sessionName ?? 'the selected year'}. Every date stays editable.
                    </span>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Unavailable — {sessionName ?? 'the selected year'} has no start and end date, so
                    there is no span to lay a pattern over. Set them under Settings → Academic years.
                  </span>
                )}
              </div>
            )}

            {rootMessage && (
              <LedgerNote tone="danger" icon={<TriangleAlert className="size-4" aria-hidden />}>
                {rootMessage}
              </LedgerNote>
            )}

            {rows.fields.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-muted-foreground">
                No instalments yet. A schedule needs at least one — pick a pattern above, or add a
                line by hand.
              </p>
            ) : (
              <div>
                {/* The heading strip. Only from `lg`, because below that the
                    columns are gone and each field carries its own label. */}
                <div
                  className={cn(
                    'hidden border-b border-border bg-surface px-5 py-2 text-left',
                    REGISTER_GRID,
                    'lg:items-end',
                  )}
                >
                  <span className="eyebrow">#</span>
                  <span className="eyebrow text-surface-foreground">Instalment</span>
                  <span className="col-span-2">
                    <span className="eyebrow block text-surface-foreground">Due dates</span>
                    <span className="block text-[0.68rem] leading-tight text-muted-foreground">
                      Shown to parents. The second date is when a fine applies
                    </span>
                  </span>
                  <span className={cn('col-span-2', PERIOD_EDGE)}>
                    <span className="eyebrow block text-surface-foreground">Period covered</span>
                    <span className="block text-[0.68rem] leading-tight text-muted-foreground">
                      What it covers — used for pro rata
                    </span>
                  </span>
                  <span />
                </div>

                <ul className="divide-y divide-border">
                  {rows.fields.map((row, index) => {
                    const savedId = lines[index]?.id;
                    /**
                     * Two different reasons a line cannot go, and the row has to
                     * say which.
                     *
                     * PRICED is a structure pointing at it — the database
                     * refuses the delete outright, so the save would fail whole.
                     * COLLECTED is money already settled against it, which the
                     * database does NOT refuse: nothing stops the row being
                     * deleted, and what is left is a receipt allocated to an
                     * instalment that no longer exists, so the fee card can no
                     * longer say what the family paid for. That one is the more
                     * dangerous of the two and it is the one with no constraint
                     * behind it, which is why `saveFeeSchedule` refuses it in
                     * the action.
                     */
                    const settled = savedId ? collectedByInstallment[savedId] : undefined;
                    const collected = (settled?.receipts ?? 0) > 0;
                    const locked = Boolean(savedId && (priced.has(savedId) || collected));
                    const issue = issueByRow.get(index);
                    const move = movingByRow.get(index);

                    return (
                      <li
                        key={row.id}
                        className={cn(
                          'grid gap-3 px-5 py-4 lg:gap-y-2 lg:py-3',
                          REGISTER_GRID,
                          issue && 'bg-warning-subtle/40',
                          !issue && move && 'bg-primary/[0.04]',
                        )}
                      >
                        {/* `lg:contents` dissolves these wrappers into the grid
                            above once there are columns to fill, so one set of
                            fields serves both layouts — no second copy of the
                            markup to keep in step, and no duplicate inputs
                            bound to the same field. */}
                        <div className="flex items-center gap-3 lg:contents">
                          <span className="text-xs font-semibold text-muted-foreground tabular-nums lg:col-start-1 lg:row-start-1 lg:pt-2">
                            {String(index + 1).padStart(2, '0')}
                          </span>

                          {/* No micro-label on this one. It is the only field
                              on the narrow layout sitting on the same line as
                              the position and the row's controls, and labelling
                              it pushes the input half a line below both. The
                              placeholder and the column heading say what it is. */}
                          <div className="min-w-0 flex-1 lg:col-start-2 lg:row-start-1">
                            <LedgerCell
                              control={form.control}
                              name={`installments.${index}.name`}
                              label={`Instalment ${index + 1} name`}
                              placeholder="Quarter 1"
                              disabled={!canEdit}
                            />
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5 lg:col-start-7 lg:row-start-1 lg:justify-end lg:pt-0.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-7"
                              disabled={!canEdit || index === 0}
                              onClick={() => rows.move(index, index - 1)}
                              aria-label={`Move instalment ${index + 1} up`}
                            >
                              <ChevronUp className="size-4" aria-hidden />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-7"
                              disabled={!canEdit || index === rows.fields.length - 1}
                              onClick={() => rows.move(index, index + 1)}
                              aria-label={`Move instalment ${index + 1} down`}
                            >
                              <ChevronDown className="size-4" aria-hidden />
                            </Button>
                            {/* A priced line cannot be removed — the database
                                refuses it, and the refusal would arrive as a
                                failed save of the whole screen. Said here
                                instead, before anything is typed. */}
                            {locked ? (
                              <span
                                className={cn(
                                  'flex size-7 items-center justify-center',
                                  collected ? 'text-warning-strong' : 'text-muted-foreground',
                                )}
                                title={
                                  collected
                                    ? `Already collected — ${formatCurrency(settled?.amount ?? 0)} over ${formatNumber(settled?.receipts ?? 0)} ${settled?.receipts === 1 ? 'receipt' : 'receipts'}. This instalment cannot be removed.`
                                    : 'A structure prices this instalment, so it cannot be removed.'
                                }
                              >
                                <Lock className="size-3.5" aria-hidden />
                                <span className="sr-only">
                                  Instalment {index + 1}{' '}
                                  {collected
                                    ? 'has already been collected and cannot be removed'
                                    : 'is priced by a structure and cannot be removed'}
                                </span>
                              </span>
                            ) : (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-7 text-muted-foreground hover:text-destructive"
                                disabled={!canEdit}
                                onClick={() => rows.remove(index)}
                                aria-label={`Remove instalment ${index + 1}`}
                              >
                                <X className="size-4" aria-hidden />
                              </Button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:contents">
                          <div className="min-w-0 lg:col-start-3 lg:row-start-1">
                            <FieldLabel>Due from</FieldLabel>
                            <LedgerCell
                              control={form.control}
                              name={`installments.${index}.due_start_date`}
                              label={`Instalment ${index + 1} due from`}
                              type="date"
                              disabled={!canEdit}
                            />
                          </div>
                          <div className="min-w-0 lg:col-start-4 lg:row-start-1">
                            <FieldLabel>Overdue from</FieldLabel>
                            <LedgerCell
                              control={form.control}
                              name={`installments.${index}.due_end_date`}
                              label={`Instalment ${index + 1} overdue from`}
                              type="date"
                              disabled={!canEdit}
                            />
                          </div>
                          <div className={cn('min-w-0 lg:col-start-5 lg:row-start-1', PERIOD_EDGE)}>
                            <FieldLabel>Covers from</FieldLabel>
                            <LedgerCell
                              control={form.control}
                              name={`installments.${index}.period_start_date`}
                              label={`Instalment ${index + 1} period from`}
                              type="date"
                              disabled={!canEdit}
                            />
                          </div>
                          <div className="min-w-0 lg:col-start-6 lg:row-start-1">
                            <FieldLabel>Covers to</FieldLabel>
                            <LedgerCell
                              control={form.control}
                              name={`installments.${index}.period_end_date`}
                              label={`Instalment ${index + 1} period to`}
                              type="date"
                              disabled={!canEdit}
                            />
                          </div>
                        </div>

                        {issue && (
                          <p className="flex items-start gap-1.5 text-xs text-warning-strong lg:col-span-4 lg:col-start-3 lg:row-start-2">
                            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                            {issue}
                          </p>
                        )}

                        {/* What this particular edit means, on the line it is
                            being made on. Said here as well as in the dialog
                            because the dialog arrives at the end — after twelve
                            other fields have been filled in — and a person who
                            has moved the wrong row's date wants to know while
                            their cursor is still in it. */}
                        {move && (
                          <p
                            className={cn(
                              'flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs lg:col-span-4 lg:col-start-3',
                              issue ? 'lg:row-start-3' : 'lg:row-start-2',
                              move.collected.receipts > 0
                                ? 'text-warning-strong'
                                : 'text-muted-foreground',
                            )}
                          >
                            <span className="tabular-nums">
                              Due date moving from{' '}
                              <span className="line-through">
                                {formatDate(move.before.start)} – {formatDate(move.before.end)}
                              </span>
                              .
                            </span>
                            {move.collected.receipts > 0 && (
                              <span className="tabular-nums">
                                {formatCurrency(move.collected.amount)} has already been collected
                                against it over {formatNumber(move.collected.receipts)}{' '}
                                {move.collected.receipts === 1 ? 'receipt' : 'receipts'} — the
                                change is recorded with your name against it.
                              </span>
                            )}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* ── A hole in the year, said at full volume ──────────────────
                This used to be the same 11px grey line whatever it said, right
                aligned, sharing a row with a button — so "Covers 1 Apr – 31 Mar
                — the whole year" and "the year runs to 31 Mar 2027, nothing is
                billed after that" were set identically. One of those is a
                receipt for a job done and the other is two months of fees
                nobody will ever be asked for. They are separated here: a plan
                that falls short states it as a note across the register, and
                the quiet confirmation stays in the foot. */}
            {coverage?.tone === 'warning' && (
              <LedgerNote tone="warning" icon={<TriangleAlert className="size-4" aria-hidden />}>
                {coverage.text}
              </LedgerNote>
            )}

            {(canEdit || coverage || lockNote) && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                {canEdit ? (
                  <Button type="button" variant="outline" size="sm" onClick={addRow}>
                    <Plus className="size-4" aria-hidden />
                    Add instalment
                  </Button>
                ) : (
                  <span />
                )}

                <div className="flex min-w-0 flex-col items-end gap-0.5 text-right">
                  {coverage?.tone !== 'warning' && coverage && (
                    <p className="text-xs tabular-nums text-muted-foreground">{coverage.text}</p>
                  )}
                  {/* The padlocks' legend. Until now the only thing that said
                      what they meant was a `title`, which a touch screen never
                      shows and a scan never finds — so a register of four amber
                      locks was four unexplained marks. */}
                  {lockNote && (
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Lock className="size-3.5 shrink-0" aria-hidden />
                      {lockNote}
                    </p>
                  )}
                </div>
              </div>
            )}
          </LedgerSheet>

          <LedgerSheet
            caption="Where it applies"
            note="A plan reaches only the classes ticked here, in the selected session."
            aside={
              <span
                className={cn(
                  'text-xs font-medium tabular-nums',
                  // Amber on the same condition as the band and the note below
                  // it, `scheduleId` included — a plan being created has not
                  // yet failed to reach anyone.
                  scheduleId !== null && classes.length > 0 && mappedCount === 0
                    ? 'text-warning-strong'
                    : 'text-muted-foreground',
                )}
              >
                {formatNumber(mappedCount)} of {formatNumber(classes.length)} mapped
              </span>
            }
          >
            {/* ── Said here as well as on the list ─────────────────────────
                `/fees/schedules` already banners the classes no live plan
                reaches, which is the right place to notice it. It is the wrong
                place to fix it — following the banner opens this editor, where
                until now an unmapped plan looked exactly like a mapped one: a
                grid of seven unticked boxes, which is also what a plan a school
                is deliberately building looks like. The warning has to survive
                the click that acts on it. */}
            {canEdit && scheduleId !== null && classes.length > 0 && mappedCount === 0 && (
              <LedgerNote tone="warning" icon={<TriangleAlert className="size-4" aria-hidden />}>
                This plan reaches no class, so nothing can be priced against it and no student will
                be billed on it. Tick the classes it covers below.
              </LedgerNote>
            )}

            <LedgerRow full>
              <ClassMapPicker
                control={form.control}
                name="class_ids"
                classes={classes}
                disabled={!canEdit}
                legend="Map classes"
                description="Select the classes this plan covers, in the selected session."
              />
            </LedgerRow>
          </LedgerSheet>

          <LedgerFooter
            label={scheduleId ? 'Save schedule' : 'Create schedule'}
            pending={pending}
            canEdit={canEdit}
            secondary={
              <Button
                type="button"
                variant="outline"
                onClick={() => router.push('/fees/schedules')}
              >
                Cancel
              </Button>
            }
          />
        </LedgerStack>
      </form>

      {/* ── Confirming a due-date move ──────────────────────────────────
          A `Dialog` rather than the ERP's `ConfirmDialog`, because this one
          collects something. `ConfirmDialog` is an `AlertDialog`, whose body is
          the accessible DESCRIPTION of the question — putting a textarea inside
          it makes the control part of the sentence a screen reader reads out as
          the prompt, and there is no way to label it properly from there. */}
      <Dialog
        open={moveConfirm !== null}
        onOpenChange={(next) => {
          if (!next && !pending) {
            setMoveConfirm(null);
            setMoveReason('');
          }
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              {moving.length === 1
                ? 'One due date is moving'
                : `${formatNumber(moving.length)} due dates are moving`}
            </DialogTitle>
            <DialogDescription>
              A due date is what the family was told, and it is what a fine is counted from.
              So the move is kept in the schedule&rsquo;s history, with your
              name and the time against it.
            </DialogDescription>
          </DialogHeader>

          <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
            {moving.map((entry) => (
              <li key={entry.id} className="px-3 py-2.5">
                <p className="text-sm font-medium">{entry.name}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs tabular-nums">
                  <span className="text-muted-foreground line-through">
                    {formatDate(entry.before.start)} – {formatDate(entry.before.end)}
                  </span>
                  <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="font-semibold">
                    {formatDate(entry.after.start)} – {formatDate(entry.after.end)}
                  </span>
                </p>
                {entry.collected.receipts > 0 && (
                  <p className="mt-1 flex items-start gap-1.5 text-xs text-warning-strong">
                    <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
                    <span className="tabular-nums">
                      {formatCurrency(entry.collected.amount)} already collected over{' '}
                      {formatNumber(entry.collected.receipts)}{' '}
                      {entry.collected.receipts === 1 ? 'receipt' : 'receipts'}.
                    </span>
                  </p>
                )}
              </li>
            ))}
          </ul>

          {/* Said only when it is true. A blanket "this may affect fines" on
              every move would be noise on the nine saves out of ten made before
              anybody has paid, and noise is how the tenth gets read past. */}
          {afterCollection.length > 0 && (
            <p className="rounded-md border border-warning/50 bg-warning-subtle px-3 py-2 text-xs text-warning-strong">
              Collection has already started on{' '}
              {afterCollection.length === 1
                ? 'one of these instalments'
                : `${formatNumber(afterCollection.length)} of these instalments`}
              . Moving the overdue date changes when a fine applies to families who have already
              paid under the old one — including fines already charged.
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="due-date-reason">Why is it moving? (optional)</Label>
            <Textarea
              id="due-date-reason"
              value={moveReason}
              onChange={(event) => setMoveReason(event.target.value)}
              maxLength={300}
              rows={3}
              placeholder="Extended by two weeks after the board exam dates were announced."
            />
            <p className="text-xs text-muted-foreground">
              Kept on the history beside the dates. Whoever asks about this in March will be reading
              this sentence.
            </p>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => {
                setMoveConfirm(null);
                setMoveReason('');
              }}
            >
              Go back
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() => {
                if (moveConfirm) save({ ...moveConfirm, due_date_reason: moveReason.trim() });
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save and record the change
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={replacing !== null}
        onOpenChange={(next) => !next && setReplacing(null)}
        title={`Replace ${rows.fields.length} ${rows.fields.length === 1 ? 'line' : 'lines'}?`}
        description={
          <>
            <p>
              The {replacingPattern?.label.toLowerCase() ?? 'chosen'} pattern replaces every
              instalment on this screen with a fresh set laid over{' '}
              {sessionName ?? 'the selected year'}.
            </p>
            {collectedIds.size > 0 && (
              <p className="mt-2 text-warning-strong">
                {collectedIds.size === 1
                  ? 'One instalment here has already been collected'
                  : `${collectedIds.size} instalments here have already been collected`}
                , and a pattern replaces every line — so the save will be refused. An instalment
                receipts point at cannot be dropped: the money would stay on the books with
                nothing left to say what it settled.
              </p>
            )}
            {priced.size > 0 && (
              <p className="mt-2 text-warning-strong">
                {priced.size === 1
                  ? 'One instalment here is priced by a structure'
                  : `${priced.size} instalments here are priced by structures`}
                , and the database will refuse to drop{' '}
                {priced.size === 1 ? 'it' : 'them'} — the save will fail. Nothing is written until
                you save, so you can still undo this by leaving the page.
              </p>
            )}
          </>
        }
        confirmLabel="Replace instalments"
        destructive
        onConfirm={() => {
          if (replacing) applyPattern(replacing);
          setReplacing(null);
        }}
      />
    </Form>
  );
}

/**
 * A field's name, on the narrow layout only.
 *
 * From `lg` the column heading above says the same thing, and repeating it on
 * every one of twelve rows would be seventy-two labels for six columns. The
 * control's real label is still rendered by `LedgerCell` and still read out;
 * this is only what a person sees once the heading strip is gone.
 */
function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1 block text-[0.65rem] font-medium tracking-[0.08em] text-muted-foreground uppercase lg:hidden">
      {children}
    </span>
  );
}
