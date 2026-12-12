'use client';

import { ChevronRight, Plus, type AppIcon } from '@/components/icon-set';
import { useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SERIES_TOKENS } from '@/features/numbering/catalogue';
import type { SeriesRun, SeriesState, TargetOption } from '@/features/numbering/queries';
import { RunForm, SeriesMapping, newRun } from '@/features/numbering/run-form';
import { cn } from '@/lib/utils';

/**
 * The rail-and-panel shape both numbering screens are built from.
 *
 * ── Why one shape for two screens ───────────────────────────────────────────
 * They are the same task at two scales. `/settings/numbering` holds every
 * number the ERP issues; the fee module's own screen holds the five a bursar
 * sets. A person who has learned one has learned the other, and until this
 * existed they were an accordion list and a rail — two answers to the question
 * "which document am I editing", neither of which was wrong and both of which
 * had to be learned.
 *
 * ── Why a rail rather than accordions ───────────────────────────────────────
 * A visitor comes for ONE document and stays on it for minutes: prefix, whether
 * the register is kept per class, a second run for the transport desk, the fee
 * head it is claimed by. In a stack of accordions that work happens inside a
 * strip that moves every time another one opens. The rail keeps the choice
 * visible and — because each entry carries its next number — answers the other
 * half of the visits without a click at all.
 *
 * ── Compact on purpose ──────────────────────────────────────────────────────
 * Nineteen documents at card scale is four screens of scrolling to see what a
 * school is numbering with. Every measure here is one step down from the ERP's
 * default: rows are `py-2`, tiles `size-8`, the description a single truncated
 * line. Nothing is smaller than the type ramp's `text-xs`, so the density comes
 * from spacing rather than from making a settings screen hard to read.
 */

export interface DocStyle {
  icon: AppIcon;
  /** The icon tile — the colour at 15%, with the icon at full strength. */
  tile: string;
  /** The same colour solid, for the band across the panel. */
  bar: string;
}

/**
 * One document in the rail: what it is, what it will be numbered next, and how
 * many books it is kept in.
 */
export function SeriesRailEntry({
  style,
  label,
  detail,
  preview,
  active,
  onSelect,
}: {
  style: DocStyle;
  label: string;
  detail: string;
  /** The next number out of the default run. Empty renders an em dash. */
  preview: string;
  active: boolean;
  onSelect: () => void;
}) {
  const Icon = style.icon;

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={active ? 'true' : undefined}
      className={cn(
        'flex w-full min-w-[13.5rem] shrink-0 items-center gap-2.5 rounded-md border px-2.5 py-2 text-left transition-colors lg:min-w-0',
        active ? 'border-primary bg-primary-subtle/40' : 'border-border bg-card hover:bg-muted/60',
      )}
    >
      <span
        className={cn('flex size-8 shrink-0 items-center justify-center rounded-md', style.tile)}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>

      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate text-[0.8125rem] leading-tight font-medium">{label}</span>
          <span className="shrink-0 font-mono text-[0.7rem] tabular-nums text-muted-foreground">
            {preview || '—'}
          </span>
        </span>
        <span className="mt-0.5 block truncate text-[0.7rem] leading-tight text-muted-foreground">
          {detail}
        </span>
      </span>

      <ChevronRight
        className={cn('size-3.5 shrink-0 text-muted-foreground', active && 'text-primary-strong')}
        aria-hidden
      />
    </button>
  );
}

/**
 * One document's numbering: the book it counts in, and any book kept apart from
 * it.
 */
export function SeriesPanel({
  state,
  style,
  targetOptions,
  sessionToken,
  canEdit,
  note,
}: {
  state: SeriesState;
  style: DocStyle;
  targetOptions: TargetOption[];
  sessionToken: string;
  canEdit: boolean;
  /** Replaces the catalogue's note — for a screen that can say it better. */
  note?: ReactNode;
}) {
  const { definition } = state;
  const [adding, setAdding] = useState<SeriesRun | null>(null);

  // A named run has to be CLAIMED by something, and what it can be claimed by
  // is what the document hands the allocator. A document numbered with nothing
  // in hand can only ever have one book, and an "Add a series" button that
  // produces a second is worse than no button, because the school only finds
  // out when the numbers do not change.
  //
  // Read off what a run may be CLAIMED BY, not what it may be counted by. The
  // two were the same list until 0505 gave the admission number targets without
  // a counter split: it may not count Class V and Class VIII apart inside one
  // run (two counters both starting at 1 hand one number to two children), but
  // a run of its own claiming Class 1, with its own start text, is exactly what
  // a school wants — and reading `dimensions` here took the Add button away
  // from the document that needed it most.
  const claimableBy = definition.targetKinds ?? definition.dimensions;
  const canAddRun = claimableBy.length > 0 || Boolean(definition.byYear);
  const Icon = style.icon;
  const headline = state.runs.find((run) => run.name === null)?.preview ?? '';

  return (
    <Card className="gap-0 overflow-hidden py-0">
      {/* The document's colour as a band across the top, so the panel and the
          rail entry that opened it are visibly the same thing. */}
      <div className={cn('h-1 w-full', style.bar)} aria-hidden />

      <div className="flex items-start gap-2.5 border-b px-3.5 py-3">
        <span
          className={cn('flex size-9 shrink-0 items-center justify-center rounded-md', style.tile)}
          aria-hidden
        >
          <Icon className="size-4.5" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-[0.9375rem] leading-tight font-semibold">{definition.label}</p>
          <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
            {definition.description}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <p className="font-mono text-lg leading-none font-semibold tabular-nums">
            {headline || '—'}
          </p>
          <p className="mt-1 text-[0.65rem] text-muted-foreground">next number</p>
        </div>
      </div>

      <div className="space-y-2.5 p-3">
        <p className="text-xs text-muted-foreground">
          {canAddRun
            ? 'The first is the book everything falls back to. Add another to give a class, a fee head, a design or a year a book of its own.'
            : 'This document counts in one book. When its number is given out, nothing is known that could tell two books apart.'}
        </p>

        {state.runs.map((run) => (
          <RunForm
            key={run.id ?? 'default'}
            definition={definition}
            run={run}
            targetOptions={targetOptions}
            sessionToken={sessionToken}
            canEdit={canEdit}
          />
        ))}

        {adding && (
          <RunForm
            definition={definition}
            run={adding}
            targetOptions={targetOptions}
            sessionToken={sessionToken}
            canEdit={canEdit}
            onCancel={() => setAdding(null)}
          />
        )}

        {canEdit && canAddRun && !adding && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setAdding(newRun(definition, state.runs.length))}
          >
            <Plus className="size-4" aria-hidden />
            Add another series
          </Button>
        )}

        <SeriesMapping state={state} />

        {note ??
          (definition.note && (
            <p className="rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground">
              {definition.note}
            </p>
          ))}
      </div>
    </Card>
  );
}

/**
 * What a number is made of, shown rather than described.
 *
 * Three parts and one of them counts by itself. A paragraph saying that is a
 * paragraph; the number itself, with its parts coloured and named under them,
 * is read in a second and in any language.
 *
 * Folded shut, and that is the compaction that matters most: it is read once
 * per school and then never again, while the work it sat on top of is done
 * every time somebody opens the screen.
 */
export function NumberAnatomy({
  sessionToken,
  /** The example prefix — the document this screen is mostly about. */
  prefix = 'ADM',
  /** `{dept}` is a staff-letter token; a fee screen has no use for it. */
  tokens = SERIES_TOKENS,
}: {
  sessionToken: string;
  prefix?: string;
  tokens?: typeof SERIES_TOKENS;
}) {
  return (
    <details className="group overflow-hidden rounded-md border border-border bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-[0.8125rem] font-medium hover:bg-muted/50">
        <ChevronRight
          className="size-3.5 text-muted-foreground transition-transform group-open:rotate-90"
          aria-hidden
        />
        How a number is built
        <span className="ml-auto font-mono text-[0.7rem] text-muted-foreground">
          {prefix} / 0001
        </span>
      </summary>

      <div className="space-y-3 border-t px-3.5 py-3">
        <div className="flex flex-wrap items-end gap-2">
          <Part
            label="Start text"
            value={`${prefix}/${sessionToken || '2025-26'}/`}
            tone="bg-chart-3/15 text-chart-3"
          />
          <Part label="Number" value="0001" tone="bg-chart-1/15 text-chart-1" note="+1 each time" />
          <Part label="End text" value="/A" tone="bg-chart-2/20 text-chart-2" note="optional" />
        </div>

        <div>
          <p className="text-xs font-medium">
            You can put these in the start or end text. The system fills them in when the
            number is given out.
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {tokens.map((token) => (
              <span
                key={token.token}
                className="inline-flex items-center gap-1 rounded-md border bg-card px-1.5 py-0.5 text-[0.7rem]"
              >
                <code className="font-mono font-medium">{token.token}</code>
                <span className="text-muted-foreground">
                  {token.label} →{' '}
                  <span className="font-mono">
                    {token.token === '{session}' ? sessionToken || token.example : token.example}
                  </span>
                </span>
              </span>
            ))}
          </div>
        </div>

        <p className="rounded-md border border-info/30 bg-info-subtle/50 p-2.5 text-[0.7rem]">
          Numbers are given out as the record is saved, so two people saving at the same moment can
          never take the same one. You can move a counter forward, but not back onto a number the
          school has already handed over.
        </p>
      </div>
    </details>
  );
}

/** One coloured piece of the example number, with its name under it. */
function Part({
  label,
  value,
  tone,
  note,
}: {
  label: string;
  value: string;
  tone: string;
  note?: string;
}) {
  return (
    <span className="space-y-0.5">
      <span className={cn('block rounded-md px-2.5 py-1.5 font-mono text-base font-semibold', tone)}>
        {value}
      </span>
      <span className="block text-[0.7rem] font-medium">{label}</span>
      {note && <span className="block text-[0.7rem] text-muted-foreground">{note}</span>}
    </span>
  );
}
