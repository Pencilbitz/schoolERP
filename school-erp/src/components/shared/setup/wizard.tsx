'use client';

import type { ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleDashed,
  MinusCircle,
  TriangleAlert,
  X,
  type AppIcon,
} from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';

import { readinessScore, type ReadinessStatus, type ReadinessStep } from './readiness';

/**
 * A module's setup, asked one question at a time.
 *
 * ── Why a wizard over a page that already works ────────────────────────────
 * A tabbed workspace is faster for a school that has done this before — it puts
 * every decision one click apart and lets you change the one you came for. It
 * is the FIRST time that defeats people: seven tabs in no stated order, each
 * answerable on its own, none of them saying which must be answered before
 * anything can go live. Somebody meeting it has to already know how the module
 * is configured to configure it.
 *
 * So this walks the same steps, in the order a school answers them, and says at
 * every point what is done and what is left. Nothing here is a second editor:
 * each step renders the exact card the tab renders, through `renderStep`, and
 * each card saves itself as it always did. The wizard owns the order and the
 * commentary and nothing else — which is why finishing it and using the tabs
 * can never produce two different schools.
 *
 * It is the chrome only: the calling screen owns which step is open and where
 * Exit goes, so this file can be dropped into any module that wants to walk a
 * readiness list without knowing what admissions or students are.
 *
 * ── Why there is no "finish" write ─────────────────────────────────────────
 * Every card on these pages saves on its own button, because every one of them
 * is editing settings that already exist and already apply. Holding those in a
 * draft until a final Finish would mean a school that got three steps in and
 * closed the tab had configured nothing — and would need a second, parallel
 * save path per card. Finish here means "I have been through them all".
 */

const STATUS_ICONS: Record<ReadinessStatus, AppIcon> = {
  done: Check,
  attention: TriangleAlert,
  todo: CircleDashed,
  off: MinusCircle,
};

const STATUS_WASH: Record<ReadinessStatus, string> = {
  done: 'bg-success text-success-foreground',
  attention: 'bg-warning-subtle text-warning-foreground ring-1 ring-warning/40',
  todo: 'bg-muted text-muted-foreground',
  off: 'bg-muted text-muted-foreground',
};

export function SetupWizard<K extends string>({
  steps,
  activeKey,
  onSelect,
  onExit,
  exitLabel = 'Exit to setup',
  finishHint = 'Last step — Finish takes you back.',
  intro = 'Answer these in order. Each one saves on its own — you can leave and come back.',
  compact = false,
  renderStep,
}: {
  steps: ReadinessStep<K>[];
  activeKey: K;
  onSelect: (key: K) => void;
  onExit: () => void;
  /** What the door out is called, in the words of the screen it opens. */
  exitLabel?: string;
  /** The line beside Finish, naming that same screen. */
  finishHint?: string;
  /**
   * The sentence under "Step n of m".
   *
   * A prop because it is a promise about what the steps do, and the promise
   * differs: admission and students save most steps in place, while every staff
   * step opens the screen that owns it. "Each one saves on its own" printed
   * above eight buttons that navigate away is the page telling its first-time
   * reader something they are about to find out is untrue.
   */
  intro?: string;
  compact?: boolean;
  /** The same cards the tabs render. The wizard never draws an editor itself. */
  renderStep: (key: K) => ReactNode;
}) {
  const index = Math.max(
    0,
    steps.findIndex((step) => step.key === activeKey),
  );
  const step = steps[index];
  const previous = index > 0 ? steps[index - 1] : null;
  const next = index < steps.length - 1 ? steps[index + 1] : null;
  const { done, total } = readinessScore(steps);
  const offCount = steps.filter((entry) => entry.status === 'off').length;

  return (
    <div className={cn('space-y-5', compact && 'min-w-0 space-y-4')}>
      <Card className={cn(compact && 'bg-linear-to-br from-primary/8 to-transparent py-3')}>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="min-w-0 space-y-1">
              <p className="eyebrow">
                Guided setup · Step {index + 1} of {steps.length}
              </p>
              <p className="text-sm text-muted-foreground">{intro}</p>
            </div>

            <div className={cn('flex items-center gap-3', compact && 'min-w-0 flex-wrap')}>
              {/*
                Two counts sat side by side saying different things — "Step 3 of
                7" on the left and "5 of 6" here — and nothing on the screen
                explained the missing one. The denominator here is deliberately
                smaller: `readinessScore` leaves out the steps a school has
                switched OFF, because a skipped step is a decision and counting
                it as an unfinished chore would mean this bar could never fill.

                So the line under it says so, and only when there is something
                to say. A school running every step sees no extra sentence.
              */}
              <div className={cn('hidden w-40 shrink-0 space-y-1.5 sm:block', compact && 'block w-32')}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="eyebrow">Set up</span>
                  <span className="text-sm font-semibold tabular-nums">
                    {done} of {total}
                  </span>
                </div>
                <Progress
                  value={total === 0 ? 0 : Math.round((done / total) * 100)}
                  aria-label={`${done} of ${total} steps in use are set up`}
                />
                {offCount > 0 && (
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    {offCount === 1
                      ? '1 step is switched off and is not counted'
                      : `${offCount} steps are switched off and are not counted`}
                  </p>
                )}
              </div>

              <Button type="button" variant="outline" onClick={onExit} className="gap-2">
                <X className="size-4" aria-hidden />
                {exitLabel}
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* The rail is horizontal and scrolls on a phone, vertical alongside the
          body from lg up — the same list either way, so the numbering a school
          reads on the checklist is the numbering it walks here.

          It is its own element rather than a `lg:hidden` CardContent inside the
          header card: hiding the content still leaves the card's own bottom
          padding, which drew an empty band under the header on every desktop. */}
      <ol className={cn('flex gap-1 overflow-x-auto rounded-lg border bg-card p-3 lg:hidden', compact && 'p-2')} aria-label="Setup steps">
        {steps.map((entry, position) => (
          <RailChip
            key={entry.key}
            step={entry}
            position={position + 1}
            active={entry.key === activeKey}
            onSelect={() => onSelect(entry.key)}
          />
        ))}
      </ol>

      <div className={cn('grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]', compact && 'gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]')}>
        <ol
          aria-label="Setup steps"
          className={cn('hidden h-fit gap-1 lg:sticky lg:top-4 lg:flex lg:flex-col', compact && 'rounded-xl border border-card-border bg-card p-2 shadow-xs')}
        >
          {steps.map((entry, position) => (
            <RailRow
              key={entry.key}
              step={entry}
              position={position + 1}
              active={entry.key === activeKey}
              onSelect={() => onSelect(entry.key)}
            />
          ))}
        </ol>

        <div className="min-w-0 space-y-5">
          <div className={cn('space-y-1', compact && 'rounded-xl border border-card-border bg-card px-4 py-3')}>
            <h2 className="text-lg font-semibold tracking-tight">{step.title}</h2>
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
              {step.description}
            </p>
            {!step.required && (
              <p className="text-xs text-muted-foreground">
                Optional. You can go past this and come back to it.
              </p>
            )}
          </div>

          {renderStep(step.key)}

          <div className={cn('flex flex-wrap items-center gap-3 border-t pt-4', compact && 'rounded-xl border border-card-border bg-card p-3')}>
            <Button
              type="button"
              variant="outline"
              onClick={() => previous && onSelect(previous.key)}
              disabled={!previous}
              className="gap-2"
            >
              <ArrowLeft className="size-4" aria-hidden />
              Back
            </Button>

            {next ? (
              <Button type="button" onClick={() => onSelect(next.key)} className="gap-2">
                Continue
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            ) : (
              <Button type="button" onClick={onExit} className="gap-2">
                <Check className="size-4" aria-hidden />
                Finish
              </Button>
            )}

            <p className="text-xs text-muted-foreground">
              {next ? `Next: ${next.title}` : finishHint}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */

function StatusDot<K extends string>({
  step,
  position,
  active,
}: {
  step: ReadinessStep<K>;
  position: number;
  active: boolean;
}) {
  const Icon = STATUS_ICONS[step.status];

  return (
    <span
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
        active ? 'bg-primary text-primary-foreground' : STATUS_WASH[step.status],
      )}
      aria-hidden
    >
      {/* The number while you are on it, the verdict once you are past it. A
          tick on the step you are editing says "done" about work in progress. */}
      {active ? position : <Icon className="size-3.5" />}
    </span>
  );
}

function RailRow<K extends string>({
  step,
  position,
  active,
  onSelect,
}: {
  step: ReadinessStep<K>;
  position: number;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? 'step' : undefined}
        className={cn(
          'flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          active
            ? 'border-primary/40 bg-primary-subtle/40'
            : 'border-transparent hover:border-border hover:bg-accent/40',
        )}
      >
        <StatusDot step={step} position={position} active={active} />
        <span className="min-w-0 flex-1">
          <span className={cn('block text-sm leading-snug', active && 'font-medium')}>
            {step.title}
          </span>
          <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
            {step.detail}
          </span>
        </span>
      </button>
    </li>
  );
}

function RailChip<K extends string>({
  step,
  position,
  active,
  onSelect,
}: {
  step: ReadinessStep<K>;
  position: number;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <li className="shrink-0">
      <button
        type="button"
        onClick={onSelect}
        aria-current={active ? 'step' : undefined}
        className={cn(
          'flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          active
            ? 'border-primary/40 bg-primary-subtle/40'
            : 'border-transparent hover:border-border hover:bg-accent/40',
        )}
      >
        <StatusDot step={step} position={position} active={active} />
        <span className={cn('text-xs whitespace-nowrap', active && 'font-medium')}>
          {step.title}
        </span>
      </button>
    </li>
  );
}
