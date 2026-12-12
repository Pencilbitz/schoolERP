'use client';

import { Filter, X } from '@/components/icon-set';
import { useId, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DatePicker } from '@/components/ui/date-picker';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_OUTCOMES,
} from '@/features/admission/constants';
import type { EnquiryDocumentStatus, EnquiryFeeStatus } from '@/features/admission/queries';
import { formatDate, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';
import type {
  AdmissionEvaluationRow,
  AdmissionOutcome,
  AdmissionStage,
} from '@/types/database';

/**
 * Narrowing the pipeline to the records somebody is actually working on.
 *
 * ── Why this is separate from the quick views ──────────────────────────────
 * The stage tiles and the chips above the table answer "what am I looking at" —
 * one click, one cut, and the answer is a headline the whole office shares.
 * This answers "of those, which ones", and the two are different in kind: a cut
 * is browsed and a filter is BUILT, over several fields, and then worked
 * against for an hour. Folding the second into the first would either bury the
 * one-click cuts under a menu or line the screen with twenty chips.
 *
 * ── Why every filter is client-side ────────────────────────────────────────
 * The page already holds the season — every enquiry for the selected year, plus
 * its fee, document, evaluation and follow-up position — because the stage
 * counts and the chip counts cannot be drawn without them. Filtering that in
 * the browser is instant and cannot disagree with the counts beside it. A
 * round trip per tick would be slower AND would let the two drift apart.
 *
 * ── Why "any" is a value rather than an absence ────────────────────────────
 * A single-choice filter with nothing selected and a single-choice filter set
 * to "everything" look identical on screen and behave identically, so they are
 * the same state here. It is what lets `activeFilterCount` be arithmetic
 * instead of a special case per field.
 */

/** A record's fee position as a filter thinks of it. */
export type FeeCut = 'any' | 'paid' | 'due' | 'none';
/** Its papers. `pending` means at least one required document is still out. */
export type DocumentCut = 'any' | 'complete' | 'pending';
export type EvaluationCut = 'any' | 'pass' | 'fail' | 'unmarked';
export type ChannelCut = 'any' | 'online' | 'counter';
export type SiblingCut = 'any' | 'yes' | 'no';
export type FollowUpCut = 'any' | 'overdue' | 'today' | 'week' | 'none' | 'custom';

export interface PipelineFilters {
  classes: string[];
  sources: string[];
  /** `none` is "no outcome recorded yet", which is most of the season. */
  outcomes: (AdmissionOutcome | 'none')[];
  channel: ChannelCut;
  fee: FeeCut;
  documents: DocumentCut;
  evaluation: EvaluationCut;
  sibling: SiblingCut;
  followUp: FollowUpCut;
  /** `yyyy-MM-dd`, both inclusive. Only read when `followUp` is `custom`. */
  followUpFrom: string | null;
  followUpTo: string | null;
  createdFrom: string | null;
  createdTo: string | null;
}

export const NO_FILTERS: PipelineFilters = {
  classes: [],
  sources: [],
  outcomes: [],
  channel: 'any',
  fee: 'any',
  documents: 'any',
  evaluation: 'any',
  sibling: 'any',
  followUp: 'any',
  followUpFrom: null,
  followUpTo: null,
  createdFrom: null,
  createdTo: null,
};

/** How many questions the user has answered. Drives the badge on the button. */
export function activeFilterCount(filters: PipelineFilters): number {
  return (
    (filters.classes.length > 0 ? 1 : 0) +
    (filters.sources.length > 0 ? 1 : 0) +
    (filters.outcomes.length > 0 ? 1 : 0) +
    (filters.channel !== 'any' ? 1 : 0) +
    (filters.fee !== 'any' ? 1 : 0) +
    (filters.documents !== 'any' ? 1 : 0) +
    (filters.evaluation !== 'any' ? 1 : 0) +
    (filters.sibling !== 'any' ? 1 : 0) +
    (filters.followUp !== 'any' ? 1 : 0) +
    (filters.createdFrom || filters.createdTo ? 1 : 0)
  );
}

/* -------------------------------------------------------------------------- */
/* The predicate                                                              */
/* -------------------------------------------------------------------------- */

/** Everything a row is judged against that is not on the row itself. */
export interface FilterContext {
  nextFollowup: Record<string, string>;
  siblings: Record<string, unknown[]>;
  evaluations: Record<string, AdmissionEvaluationRow>;
  fees: Record<string, EnquiryFeeStatus>;
  documents: Record<string, EnquiryDocumentStatus>;
  /** `yyyy-MM-dd`. Passed in so every comparison on one render agrees. */
  today: string;
}

interface FilterableRow {
  id: string;
  class_applied: string | null;
  source: string | null;
  outcome: AdmissionOutcome | null;
  status: AdmissionStage;
  submitted_online: boolean;
  student_id: string | null;
  created_at: string;
}

/**
 * Every answered question, ANDed.
 *
 * Within one question the values are ORed — "Grade 5 or Grade 6" is what
 * ticking two classes means, and intersecting them would return nothing and
 * look broken. Between questions they narrow, which is the only reading of
 * "Grade 5, arrived online, fee unpaid" that a registrar would expect.
 */
export function matchesFilters(
  row: FilterableRow,
  filters: PipelineFilters,
  ctx: FilterContext,
): boolean {
  if (filters.classes.length > 0 && !filters.classes.includes(row.class_applied ?? '')) {
    return false;
  }

  if (filters.sources.length > 0 && !filters.sources.includes(row.source ?? '')) {
    return false;
  }

  if (filters.outcomes.length > 0 && !filters.outcomes.includes(row.outcome ?? 'none')) {
    return false;
  }

  if (filters.channel === 'online' && !row.submitted_online) return false;
  if (filters.channel === 'counter' && row.submitted_online) return false;

  if (filters.fee !== 'any') {
    const fee = ctx.fees[row.id];
    // A class with no fee configured is a third state, not a paid one. Asking
    // for "unpaid" must not return every applicant a school charges nothing.
    const charged = Boolean(fee && fee.due > 0);
    if (filters.fee === 'none' && charged) return false;
    if (filters.fee === 'paid' && (!charged || fee!.paid < fee!.due)) return false;
    if (filters.fee === 'due' && (!charged || fee!.paid >= fee!.due)) return false;
  }

  if (filters.documents !== 'any') {
    const docs = ctx.documents[row.id];
    // Absent means the record is not yet expected to have handed anything in.
    // It is neither complete nor pending, so both cuts exclude it.
    if (!docs) return false;
    if (filters.documents === 'complete' && docs.provided < docs.required) return false;
    if (filters.documents === 'pending' && docs.provided >= docs.required) return false;
  }

  if (filters.evaluation !== 'any') {
    const verdict = ctx.evaluations[row.id]?.verdict;
    if (!verdict) return false;
    if (filters.evaluation === 'pass' && verdict !== 'pass') return false;
    if (filters.evaluation === 'fail' && verdict !== 'fail') return false;
    if (
      filters.evaluation === 'unmarked' &&
      verdict !== 'not_started' &&
      verdict !== 'in_progress'
    ) {
      return false;
    }
  }

  if (filters.sibling !== 'any') {
    const hasSibling = (ctx.siblings[row.id]?.length ?? 0) > 0;
    if (filters.sibling === 'yes' && !hasSibling) return false;
    if (filters.sibling === 'no' && hasSibling) return false;
  }

  if (filters.followUp !== 'any') {
    const due = ctx.nextFollowup[row.id] ?? null;

    if (filters.followUp === 'none') {
      if (due) return false;
    } else if (!due) {
      return false;
    } else if (filters.followUp === 'overdue') {
      // A record that became a student is finished with, however old its last
      // planned call is — the same test the "due" chip and the row badge use.
      if (!(due <= ctx.today && !row.student_id)) return false;
    } else if (filters.followUp === 'today') {
      if (due !== ctx.today) return false;
    } else if (filters.followUp === 'week') {
      if (due < ctx.today || due > addDays(ctx.today, 7)) return false;
    } else if (filters.followUp === 'custom') {
      if (filters.followUpFrom && due < filters.followUpFrom) return false;
      if (filters.followUpTo && due > filters.followUpTo) return false;
    }
  }

  // `created_at` is a timestamp and the bounds are dates, so the comparison is
  // made on the date part. Both ends inclusive: a school asking for "the 4th to
  // the 6th" means three days, not two and a bit.
  const createdOn = row.created_at.slice(0, 10);
  if (filters.createdFrom && createdOn < filters.createdFrom) return false;
  if (filters.createdTo && createdOn > filters.createdTo) return false;

  return true;
}

/** `yyyy-MM-dd` plus n days, in the same format. */
function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

/* -------------------------------------------------------------------------- */
/* The pills                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Every answered question, in words, with the one control that unanswers it.
 *
 * A filter set inside a popover and then forgotten is the classic way a list
 * "loses" records — somebody ticks Grade 5 on Monday, comes back on Tuesday and
 * reports that half the applicants have vanished. The pills exist so the state
 * is never hidden: what is narrowing this list is always readable without
 * opening anything, and removable without opening anything either.
 */
export function describeFilters(
  filters: PipelineFilters,
): { key: keyof PipelineFilters; label: string; clear: Partial<PipelineFilters> }[] {
  const pills: { key: keyof PipelineFilters; label: string; clear: Partial<PipelineFilters> }[] =
    [];

  if (filters.classes.length > 0) {
    pills.push({
      key: 'classes',
      label:
        filters.classes.length === 1
          ? `Class ${filters.classes[0] || 'not set'}`
          : `${filters.classes.length} classes`,
      clear: { classes: [] },
    });
  }

  if (filters.sources.length > 0) {
    pills.push({
      key: 'sources',
      label:
        filters.sources.length === 1
          ? titleCase(filters.sources[0] || 'not set')
          : `${filters.sources.length} sources`,
      clear: { sources: [] },
    });
  }

  if (filters.outcomes.length > 0) {
    pills.push({
      key: 'outcomes',
      label:
        filters.outcomes.length === 1
          ? filters.outcomes[0] === 'none'
            ? 'No outcome yet'
            : ADMISSION_OUTCOME_LABELS[filters.outcomes[0] as AdmissionOutcome]
          : `${filters.outcomes.length} outcomes`,
      clear: { outcomes: [] },
    });
  }

  if (filters.channel !== 'any') {
    pills.push({
      key: 'channel',
      label: filters.channel === 'online' ? 'From the online form' : 'Entered at the office',
      clear: { channel: 'any' },
    });
  }

  if (filters.fee !== 'any') {
    pills.push({
      key: 'fee',
      label: FEE_LABELS[filters.fee],
      clear: { fee: 'any' },
    });
  }

  if (filters.documents !== 'any') {
    pills.push({
      key: 'documents',
      label: DOCUMENT_LABELS[filters.documents],
      clear: { documents: 'any' },
    });
  }

  if (filters.evaluation !== 'any') {
    pills.push({
      key: 'evaluation',
      label: EVALUATION_LABELS[filters.evaluation],
      clear: { evaluation: 'any' },
    });
  }

  if (filters.sibling !== 'any') {
    pills.push({
      key: 'sibling',
      label: filters.sibling === 'yes' ? 'Sibling already here' : 'No sibling here',
      clear: { sibling: 'any' },
    });
  }

  if (filters.followUp !== 'any') {
    pills.push({
      key: 'followUp',
      label:
        filters.followUp === 'custom'
          ? `Follow-up ${describeRange(filters.followUpFrom, filters.followUpTo)}`
          : FOLLOWUP_LABELS[filters.followUp],
      clear: { followUp: 'any', followUpFrom: null, followUpTo: null },
    });
  }

  if (filters.createdFrom || filters.createdTo) {
    pills.push({
      key: 'createdFrom',
      label: `Created ${describeRange(filters.createdFrom, filters.createdTo)}`,
      clear: { createdFrom: null, createdTo: null },
    });
  }

  return pills;
}

function describeRange(from: string | null, to: string | null): string {
  if (from && to) return `${formatDate(from)} – ${formatDate(to)}`;
  if (from) return `from ${formatDate(from)}`;
  if (to) return `until ${formatDate(to)}`;
  return 'any date';
}

/* -------------------------------------------------------------------------- */
/* The words                                                                   */
/* -------------------------------------------------------------------------- */

const FEE_LABELS: Record<FeeCut, string> = {
  any: 'Any',
  paid: 'Fee paid',
  due: 'Fee outstanding',
  none: 'No fee charged',
};

const DOCUMENT_LABELS: Record<DocumentCut, string> = {
  any: 'Any',
  complete: 'Documents complete',
  pending: 'Documents pending',
};

const EVALUATION_LABELS: Record<EvaluationCut, string> = {
  any: 'Any',
  pass: 'Passed the test',
  fail: 'Did not pass',
  unmarked: 'Waiting to be marked',
};

const FOLLOWUP_LABELS: Record<FollowUpCut, string> = {
  any: 'Any',
  overdue: 'Follow-up overdue',
  today: 'Follow-up today',
  week: 'Follow-up this week',
  none: 'No follow-up planned',
  custom: 'Follow-up in a date range',
};

/* -------------------------------------------------------------------------- */
/* The control                                                                 */
/* -------------------------------------------------------------------------- */

export interface FilterOptions {
  /** The classes actually present in the season, not every class configured. */
  classes: string[];
  sources: string[];
  /** Hidden entirely when nothing is charged: an empty question is noise. */
  showFee: boolean;
  showDocuments: boolean;
  showEvaluation: boolean;
  showSiblings: boolean;
}

export function PipelineFilterButton({
  filters,
  onChange,
  options,
  matching,
  total,
}: {
  filters: PipelineFilters;
  onChange: (next: PipelineFilters) => void;
  options: FilterOptions;
  /** Records the current answers admit, and records there are, for the footer. */
  matching: number;
  total: number;
}) {
  /**
   * Held open by this component rather than by Radix alone.
   *
   * Only so the footer can have a Done button. A panel this size needs a way
   * out that is not "click somewhere harmless" — on a laptop the space beside
   * a 46rem popover is the table, and dismissing a filter by clicking a row
   * opens that record.
   */
  const [open, setOpen] = useState(false);
  const count = activeFilterCount(filters);
  const set = (patch: Partial<PipelineFilters>) => onChange({ ...filters, ...patch });

  const toggle = <K extends 'classes' | 'sources' | 'outcomes'>(
    key: K,
    value: PipelineFilters[K][number],
  ) => {
    const current = filters[key] as string[];
    const next = current.includes(value as string)
      ? current.filter((item) => item !== value)
      : [...current, value as string];
    set({ [key]: next } as Partial<PipelineFilters>);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant={count > 0 ? 'secondary' : 'outline'} size="sm">
          <Filter className="size-4" aria-hidden />
          Filters
          {count > 0 && (
            <span className="ml-0.5 inline-flex size-5 items-center justify-center rounded-full bg-primary text-[0.65rem] font-semibold tabular-nums text-primary-foreground">
              {count}
            </span>
          )}
        </Button>
      </PopoverTrigger>

      {/*
        ── Why this is wide and columned rather than a tall scroller ─────────
        There are ten questions here. Stacked one per row in a 22rem column
        they came to roughly three screens of scrolling, and the ones past the
        fold — documents, the entrance test, the follow-up range — were the
        ones the office actually needed and could not see. A filter you have to
        go looking for is one nobody knows exists.

        Two columns of grouped questions puts every one of them on screen at
        once on a laptop, and the grid collapses to the old single column on a
        narrow window, where scrolling is the only option anyway.
      */}
      <PopoverContent
        align="start"
        // Keeps a gap between the panel and the window edge, and is what makes
        // the available-height variable below account for the same gap.
        collisionPadding={16}
        /*
          ── Why the height comes from Radix and not from a number ──────────
          It was `max-h-[min(38rem,68vh)]`, and that is a guess about a
          measurement only the browser has. The trigger sits some 400px down
          the page, so a panel 68vh tall anchored under it runs off the bottom
          of the window — the Dates group and the footer were simply not on
          screen, and a control you cannot see is a control that does not
          exist. Radix measures the room below the trigger and publishes it;
          the panel is that tall and never taller, and the body scrolls inside
          while the header and footer stay put.
        */
        className="flex max-h-[var(--radix-popover-content-available-height)] w-[min(46rem,calc(100vw-2rem))] flex-col overflow-hidden p-0"
        onPointerDownOutside={(event) => {
          // The date fields hang a calendar off a popover of their OWN, which
          // portals outside this one — so picking a date counts as an outside
          // click and would close the whole panel out from under the cursor.
          const target = event.target as HTMLElement | null;
          if (target?.closest('[data-slot="popover-content"]')) event.preventDefault();
        }}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b bg-surface px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm leading-none font-semibold">Narrow the list</p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Each answer narrows what the last one left. Ticking two of the same question widens it.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 px-2 text-xs"
            disabled={count === 0}
            onClick={() => onChange(NO_FILTERS)}
          >
            Reset
          </Button>
        </header>

        {/* `min-h-0` is what lets a flex child actually shrink and scroll —
            without it the body keeps its content height and pushes the footer
            off the bottom, which is the bug this whole block exists to fix. */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            <Group title="Who they are">
              {options.classes.length > 0 && (
                <CheckGroup
                  label="Class applied"
                  values={options.classes}
                  selected={filters.classes}
                  onToggle={(value) => toggle('classes', value)}
                  format={(value) => value || 'Not set'}
                />
              )}

              {options.sources.length > 0 && (
                <CheckGroup
                  label="How they reached you"
                  values={options.sources}
                  selected={filters.sources}
                  onToggle={(value) => toggle('sources', value)}
                  format={(value) => (value ? titleCase(value) : 'Not set')}
                />
              )}

              <ChoiceGroup
                label="Online or at the office"
                value={filters.channel}
                onChange={(value) => set({ channel: value as ChannelCut })}
                options={[
                  { value: 'any', label: 'Any' },
                  { value: 'online', label: 'Online form' },
                  { value: 'counter', label: 'At the office' },
                ]}
              />

              {options.showSiblings && (
                <ChoiceGroup
                  label="Sibling in the school"
                  value={filters.sibling}
                  onChange={(value) => set({ sibling: value as SiblingCut })}
                  options={[
                    { value: 'any', label: 'Any' },
                    { value: 'yes', label: 'Has one' },
                    { value: 'no', label: 'None found' },
                  ]}
                />
              )}
            </Group>

            <Group title="Where they stand">
              <CheckGroup
                label="Outcome"
                values={[...ADMISSION_OUTCOMES, 'none']}
                selected={filters.outcomes}
                onToggle={(value) => toggle('outcomes', value as AdmissionOutcome | 'none')}
                format={(value) =>
                  value === 'none'
                    ? 'Not decided yet'
                    : ADMISSION_OUTCOME_LABELS[value as AdmissionOutcome]
                }
              />

              {options.showFee && (
                <ChoiceGroup
                  label="Application fee"
                  value={filters.fee}
                  onChange={(value) => set({ fee: value as FeeCut })}
                  options={(['any', 'due', 'paid', 'none'] as FeeCut[]).map((value) => ({
                    value,
                    label: FEE_LABELS[value],
                  }))}
                />
              )}

              {options.showDocuments && (
                <ChoiceGroup
                  label="Documents"
                  value={filters.documents}
                  onChange={(value) => set({ documents: value as DocumentCut })}
                  options={(['any', 'pending', 'complete'] as DocumentCut[]).map((value) => ({
                    value,
                    label: DOCUMENT_LABELS[value],
                  }))}
                />
              )}

              {options.showEvaluation && (
                <ChoiceGroup
                  label="Entrance exam"
                  value={filters.evaluation}
                  onChange={(value) => set({ evaluation: value as EvaluationCut })}
                  options={(['any', 'unmarked', 'pass', 'fail'] as EvaluationCut[]).map(
                    (value) => ({ value, label: EVALUATION_LABELS[value] }),
                  )}
                />
              )}
            </Group>

            {/* Full width: the two ranges sit side by side here, and stacking
                them under a half-width column would put four date boxes in a
                single file down the panel. */}
            <Group title="Dates" className="sm:col-span-2">
              <ChoiceGroup
                label="Follow-up"
                value={filters.followUp}
                onChange={(value) =>
                  set(
                    value === 'custom'
                      ? { followUp: 'custom' }
                      : { followUp: value as FollowUpCut, followUpFrom: null, followUpTo: null },
                  )
                }
                options={(
                  ['any', 'overdue', 'today', 'week', 'none', 'custom'] as FollowUpCut[]
                ).map((value) => ({ value, label: FOLLOWUP_LABELS[value] }))}
              />

              <div className="grid gap-4 sm:grid-cols-2">
                {/* The custom range appears only once it has been asked for.
                    Two date boxes sitting permanently under a set of buttons
                    that already answer the question read as a second,
                    competing filter. */}
                {filters.followUp === 'custom' && (
                  <DateRange
                    label="Follow-up falls between"
                    from={filters.followUpFrom}
                    to={filters.followUpTo}
                    onChange={(from, to) => set({ followUpFrom: from, followUpTo: to })}
                  />
                )}

                <DateRange
                  label="Record created between"
                  from={filters.createdFrom}
                  to={filters.createdTo}
                  onChange={(from, to) => set({ createdFrom: from, createdTo: to })}
                />
              </div>
            </Group>
          </div>
        </div>

        {/*
          What the answers come to, before the panel is closed.

          The count is the whole reason a filter is being built, and reading it
          off the table behind a 46rem panel is not possible. It also makes an
          over-narrow filter obvious at the moment it is made rather than after
          the office concludes the records have gone missing.
        */}
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t bg-surface px-4 py-2.5">
          <p className="text-xs text-muted-foreground">
            <span
              className={cn(
                'font-semibold tabular-nums',
                matching === 0 ? 'text-destructive' : 'text-foreground',
              )}
            >
              {matching}
            </span>{' '}
            of <span className="tabular-nums">{total}</span>{' '}
            {total === 1 ? 'record' : 'records'} match
          </p>
          <Button size="sm" onClick={() => setOpen(false)}>
            Done
          </Button>
        </footer>
      </PopoverContent>
    </Popover>
  );
}

/**
 * A heading and the questions under it.
 *
 * Three groups rather than ten loose questions, because "which of these ten is
 * about the fee" is a question the eye should not have to ask. The heading is
 * the quiet one and the question labels are the readable ones — the reverse of
 * how this started, where every legend was uppercase and nothing led.
 */
function Group({
  title,
  className,
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cn('space-y-3.5', className)}>
      <h3 className="border-b pb-1.5 text-[0.7rem] font-semibold tracking-wider text-muted-foreground uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The removable summary of what is currently narrowing the list. */
export function ActiveFilterPills({
  filters,
  onChange,
  className,
}: {
  filters: PipelineFilters;
  onChange: (next: PipelineFilters) => void;
  className?: string;
}) {
  const pills = describeFilters(filters);
  if (pills.length === 0) return null;

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      <span className="text-xs text-muted-foreground">Filtered by</span>
      {pills.map((pill) => (
        <button
          key={pill.key}
          type="button"
          onClick={() => onChange({ ...filters, ...pill.clear })}
          className={cn(
            'inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary-subtle px-2.5 py-1',
            'text-xs font-medium text-primary-strong transition-colors hover:bg-primary/15',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          )}
          aria-label={`Remove filter: ${pill.label}`}
        >
          {pill.label}
          <X className="size-3" aria-hidden />
        </button>
      ))}
      {pills.length > 1 && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => onChange(NO_FILTERS)}
        >
          Clear all
        </Button>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Pieces                                                                      */
/* -------------------------------------------------------------------------- */

function CheckGroup({
  label,
  values,
  selected,
  onToggle,
  format,
}: {
  label: string;
  values: readonly string[];
  selected: readonly string[];
  onToggle: (value: string) => void;
  format: (value: string) => string;
}) {
  /**
   * Prefixes the per-answer ids.
   *
   * Three of these render in one popover — class, status, source — and an id
   * has to be unique across the whole document, not just within one group.
   * Positional rather than the answer itself, because an answer is a display
   * string ("Grade 1") and `htmlFor` cannot name an id with a space in it.
   */
  const groupId = useId();

  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium text-foreground">{label}</legend>
      {/* Two columns, because a season has fifteen classes and one column of
          fifteen is most of the popover's height for one question. */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 pt-1">
        {/* The row is a <div> that CONTAINS the box and a sibling <label> that
            points at it — never a <label> wrapping it. Radix renders a Checkbox
            as a <button>, and a <label> forwards activation to the control it
            wraps, so the two re-fire at each other until the tab stops
            answering. The `has-[…]` relation has to stay on the element the box
            is still inside. */}
        {values.map((value, index) => {
          const optionId = `${groupId}-${index}`;
          return (
            <div
              key={value}
              className="flex items-center gap-2 text-sm has-[button[data-state=checked]]:font-medium"
            >
              <Checkbox
                id={optionId}
                checked={selected.includes(value)}
                onCheckedChange={() => onToggle(value)}
              />
              <label htmlFor={optionId} className="min-w-0 flex-1 cursor-pointer truncate">
                {format(value)}
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * One answer from a few, drawn as buttons rather than a dropdown.
 *
 * A `<Select>` per question would be four clicks to read four states; these are
 * short lists whose whole vocabulary fits on screen, and seeing the alternatives
 * is most of what tells a registrar the filter exists at all.
 */
function ChoiceGroup({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium text-foreground">{label}</legend>
      <div className="flex flex-wrap gap-1.5 pt-1">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={value === option.value}
            className={cn(
              'rounded-md border px-2 py-1 text-xs transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              value === option.value
                ? 'border-primary bg-primary-subtle font-medium text-primary-strong'
                : 'border-border hover:bg-muted',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function DateRange({
  label,
  from,
  to,
  onChange,
}: {
  label: string;
  from: string | null;
  to: string | null;
  onChange: (from: string | null, to: string | null) => void;
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium text-foreground">{label}</legend>
      <div className="grid grid-cols-2 gap-2 pt-1">
        <DatePicker
          value={from}
          onChange={(value) => onChange(value, to)}
          placeholder="From"
          clearable
          // Bounded by each other so a range that can match nothing cannot be
          // built: a "from" after the "to" is a filter that silently empties
          // the list and looks like lost data.
          max={to ?? undefined}
        />
        <DatePicker
          value={to}
          onChange={(value) => onChange(from, value)}
          placeholder="To"
          clearable
          min={from ?? undefined}
        />
      </div>
    </fieldset>
  );
}
