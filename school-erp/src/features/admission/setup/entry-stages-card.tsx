'use client';

import { Info, PlayCircle, TriangleAlert } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { ADMISSION_STAGES, ADMISSION_STAGE_LABELS } from '@/features/admission/constants';
import { STAGE_ICON } from '@/features/admission/stage-visuals';
import { saveEntryStages } from '@/features/admission/settings-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import type { AdmissionStage } from '@/types/database';
import { Callout, SaveRow, SetupCard, ToggleRow } from '@/components/shared/setup/shell';
import { notifyActionFailure } from '@/components/feedback/notice';

/**
 * Where a new record is allowed to start — one switch.
 *
 * Separate from "Steps you use", which is the neighbouring card, because the
 * two answer different questions about the same list: that one says which
 * steps a record PASSES THROUGH, this one says whether it may BEGIN anywhere
 * other than at the enquiry.
 *
 * ── Why this is a switch and not a stage-by-stage list ─────────────────────
 * It was a list first (0082), on the reasoning that a school taking completed
 * forms at the counter has no wish to let anybody create a record already
 * sitting in Evaluation. In use that turned out to be a distinction the office
 * does not draw: the question they actually ask is "do we type records in
 * halfway, or does everything come in as an enquiry and get walked forward" —
 * one answer, changed with the admission season, not five.
 *
 * Five switches to express one answer is five chances to express it wrongly,
 * and a school that ticks Application but not Evaluation has not made itself
 * safer — a record started at Application skipped the same conditions either
 * way. So the school answers once, and every step it RUNS (the card above) is
 * a step it may start a record at.
 *
 * The list is still what is stored: `entry_stages` is written with every stage,
 * `admission_entry_stages()` intersects it with the stages the school actually
 * runs, and the switch decides whether it is consulted at all (0227). Turning a
 * step off on the card above therefore removes it as a starting point too,
 * without this card having to know that rule or hold a second copy of it.
 *
 * ── Why the note about checks is on the card and not in a tooltip ──────────
 * The checks under "Rules" are applied when a record MOVES. A record that
 * starts at a later step has not moved, so none of them were ever applied to
 * it. A school switching this on is deciding, in that moment, that some records
 * will skip its own fee rule — that belongs next to the switch, in the words a
 * school would use, not behind an icon.
 */
export function EntryStagesCard({
  skipped,
  directEntry,
  canEdit,
}: {
  skipped: AdmissionStage[];
  /** Whether records may be created at a step past the enquiry. See 0227. */
  directEntry: boolean;
  canEdit: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [direct, setDirect] = useState(directEntry);

  // What the switch actually buys, named rather than described: the steps this
  // school runs, past the enquiry every record can already be taken at.
  const offered = ADMISSION_STAGES.filter(
    (stage) => stage !== 'enquiry' && !skipped.includes(stage),
  );

  const dirty = direct !== directEntry;

  function save() {
    startTransition(async () => {
      // Every stage is stored, always. The switch is the lever; the stages the
      // school does not run are dropped when this is read, so a list narrower
      // than "all of them" would only be a second, invisible answer to the
      // question the Steps card already asks.
      const result = await saveEntryStages({
        direct_entry_enabled: direct,
        entry_stages: [...ADMISSION_STAGES],
      });
      if (result.ok) {
        toast.success(
          direct
            ? 'Saved. Staff can now start a record at any step this school uses.'
            : 'Saved. Every new record now starts as an enquiry.',
        );
        return;
      }
      // Put the switch back: one left on beside an error saying it was not
      // saved is the screen disagreeing with the school's own setup.
      setDirect(directEntry);
      notifyActionFailure(result, { title: 'That could not be saved.' });
    });
  }

  return (
    <SetupCard
      icon={PlayCircle}
      title="Where a new record starts"
      description="Any record can be entered as an enquiry. This setting decides whether your office can also enter a record at a later stage — for example a completed form handed in at the counter — instead of entering it as an enquiry and moving it through steps that nobody actually carried out."
      footer={
        canEdit ? (
          <SaveRow
            onSave={save}
            dirty={dirty}
            pending={pending}
            hint="Records that already exist keep the step they were created at."
          />
        ) : undefined
      }
    >
      <ToggleRow
        highlight
        label="Let staff start a record at a later step"
        description={
          direct
            ? 'The New button offers each step below. A record created there skips the steps before it.'
            : 'Off. Every new record starts as an enquiry and is moved forward one step at a time. A record entered halfway is refused, both on screen and by the server.'
        }
        checked={direct}
        disabled={!canEdit || pending}
        onCheckedChange={setDirect}
      />

      {/* Not a control — the steps this school runs, which are exactly the ones
          the switch turns into starting points. Which steps those are is
          decided one card up, and saying so here is cheaper than letting an
          administrator wonder why Evaluation is missing. */}
      <div className={cn('rounded-lg border p-3', !direct && 'bg-muted/30 opacity-70')}>
        <p className="eyebrow">
          {direct ? 'A record can start at' : 'Would be offered if you turn this on'}
        </p>
        {offered.length ? (
          <ul className="mt-2 flex flex-wrap gap-2">
            <li className="inline-flex items-center gap-1.5 rounded-lg border border-dashed px-2 py-1 text-xs font-medium text-muted-foreground">
              Enquiry — always
            </li>
            {offered.map((stage) => {
              const Icon = STAGE_ICON[stage];
              return (
                <li
                  key={stage}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium',
                    direct
                      ? 'border-primary/30 bg-primary-subtle text-primary-strong'
                      : 'bg-muted text-muted-foreground',
                  )}
                >
                  <Icon className="size-3.5" aria-hidden />
                  {ADMISSION_STAGE_LABELS[stage]}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">
            This school runs no step past the enquiry, so there is nowhere else to start a record.
            That is decided by <strong>Steps you use</strong>, above.
          </p>
        )}
      </div>

      {direct ? (
        <Callout tone="warning" icon={TriangleAlert}>
          The checks on the <strong>Rules</strong> tab are applied when a record{' '}
          <em>moves forward</em>. A record that starts at a later step never moved, so the fee, the
          documents and the marks were never asked of it. Whoever creates one there is taking that
          call.
        </Callout>
      ) : (
        <Callout tone="muted" icon={Info}>
          Every record enters as an enquiry and is moved forward, so every check on the{' '}
          <strong>Rules</strong> tab is applied to every record.
        </Callout>
      )}
    </SetupCard>
  );
}
