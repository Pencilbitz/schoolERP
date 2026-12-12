'use client';

import { CheckCircle2, Globe, Settings2 } from '@/components/icon-set';
import Link from 'next/link';

import {
  ADMISSION_STAGE_DESCRIPTIONS,
  ADMISSION_STAGE_LABELS,
} from '@/features/admission/constants';
import {
  STAGE_COUNT_LABEL,
  STAGE_ICON,
  STAGE_TONE,
} from '@/features/admission/stage-visuals';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AdmissionStage } from '@/types/database';
import { PortalLink } from './portal-link';

/**
 * The pipeline, drawn as the pipeline.
 *
 * The stages were a row of equal tabs, which said nothing about the fact that
 * they are an ORDER rather than a set of categories — and that is the
 * misreading that has staff treating Evaluation as a label to apply rather than
 * a place a record arrives at. Left to right, numbered, is the whole argument.
 *
 * Not "the only direction". 0033 permits a backward move when a reason of at
 * least ten characters is recorded, precisely because forbidding it made staff
 * edit around the workflow and leave no trace. The drawing does not claim it is
 * impossible.
 *
 * It doubles as the filter, so the thing that shows you where the season stands
 * is the thing you click to work on part of it. That is why each stage is a
 * button rather than a figure, and why the pressed one is stated with
 * `aria-pressed` and not by colour alone.
 *
 * ── Why the column count is not fixed at the number of stages ─────────────
 * It was a four-column grid once, on the assumption that the pipeline is four
 * steps. 0077 made that false by adding a fifth, 0234 made it true again by
 * removing it, and a school may switch either of the middle two off (0078) —
 * so the number of tiles drawn is between two and four and is not knowable
 * here.
 *
 * The tiles are therefore compact and horizontal, and the count of columns
 * follows the WIDTH. The order survives every breakpoint because reading order
 * does: two per row on a phone, three on a tablet, the whole pipeline in one
 * line from `lg` up, which is where the design's single row belongs.
 */

export interface PortalStatus {
  enabled: boolean;
  /** The session the public form files into — routinely next year, not this one. */
  sessionName: string | null;
  closesOn: string | null;
  /** True once `closes_on` is in the past: switched on, publishing nothing. */
  expired: boolean;
  /**
   * The public address of this school's form, absolute.
   *
   * Built on the server from the host the request arrived on, so a school on
   * its own domain sees its own domain rather than whatever a config file was
   * last set to — the same rule the exam result links follow.
   */
  url: string | null;
  schoolName: string;
}

export function StageStepper({
  stages,
  counts,
  selected,
  onSelect,
  portal,
  canConfigure,
}: {
  /**
   * The stages this school runs — see 0078. Passed in rather than read from
   * ADMISSION_STAGES so this draws the pipeline the school has, not the one the
   * application ships. The ordinals below number what is DRAWN, so a school
   * that skips Evaluation reads 01..03 rather than 01, 02, 04 — the gap would
   * be an invitation to go looking for a stage that was switched off on
   * purpose.
   */
  stages: readonly AdmissionStage[];
  counts: Record<AdmissionStage, number>;
  /** Null when the current filter is not a stage — "All", or follow-up due. */
  selected: AdmissionStage | null;
  onSelect: (stage: AdmissionStage) => void;
  portal: PortalStatus;
  canConfigure: boolean;
}) {
  return (
    <div className="overflow-hidden rounded-none border bg-card">
      {/* Column count follows the number of stages actually drawn: four tiles
          stretched across a row sized for four is right, and two tiles
          stretched across it are two tiles with two holes. */}
      <ol
        className={cn(
          'grid grid-cols-2 gap-2 p-3 sm:grid-cols-3 2xl:grid-fill-3',
          stages.length >= 5 ? 'lg:grid-cols-5 2xl:grid-fill-5' : stages.length === 4 ? 'lg:grid-cols-4 2xl:grid-fill-4' : 'lg:grid-cols-3 2xl:grid-fill-3',
        )}
      >
        {stages.map((stage, index) => {
          const active = selected === stage;
          const tone = STAGE_TONE[stage];
          const Icon = STAGE_ICON[stage];
          const count = counts[stage] ?? 0;

          return (
            <li key={stage}>
              <button
                type="button"
                onClick={() => onSelect(stage)}
                aria-pressed={active}
                title={ADMISSION_STAGE_DESCRIPTIONS[stage]}
                className={cn(
                  'group flex h-full w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none',
                  active
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-surface hover:bg-muted',
                )}
              >
                {/*
                  On the selected tile the glyph drops its own stage colour: a
                  coloured disc on a solid primary ground is two competing
                  fills, and the tile is already saying "here" louder than any
                  disc can.
                */}
                <span
                  className={cn(
                    'flex size-9 shrink-0 items-center justify-center rounded-lg',
                    active ? 'bg-white/15 text-primary-foreground' : tone.tile,
                  )}
                  aria-hidden
                >
                  <Icon className="size-4.5" />
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-1.5">
                    {/* The ordinal, quiet. It carries the order for anyone who
                        meets the stages out of sequence — on a phone, where the
                        row has wrapped. */}
                    <span
                      className={cn(
                        'text-[10px] font-semibold tabular-nums',
                        active ? 'text-primary-foreground/70' : 'text-muted-foreground',
                      )}
                    >
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="truncate text-sm font-semibold tracking-tight">
                      {ADMISSION_STAGE_LABELS[stage]}
                    </span>
                  </span>

                  <span
                    className={cn(
                      'mt-0.5 block truncate text-xs',
                      active ? 'text-primary-foreground/80' : 'text-muted-foreground',
                    )}
                  >
                    <span className="font-semibold tabular-nums">{count}</span>{' '}
                    {STAGE_COUNT_LABEL[stage]}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <PortalNotice portal={portal} canConfigure={canConfigure} />
    </div>
  );
}

/**
 * Whether the school has a front door open, said plainly.
 *
 * The switch and the session are two separate settings and either one alone
 * publishes nothing, so "on" is not the whole answer — a school that has
 * enabled the portal but has no session accepting admissions has a link that
 * shows a closed form, and would otherwise find that out from a parent.
 */
function PortalNotice({ portal, canConfigure }: { portal: PortalStatus; canConfigure: boolean }) {
  const live = portal.enabled && !portal.expired && portal.sessionName !== null;

  const message = !portal.enabled
    ? 'Online admission is off — applications can only be entered at the office.'
    : portal.expired
      ? `The online form closed on ${formatDate(portal.closesOn)} and is no longer accepting applications.`
      : portal.sessionName === null
        ? 'Online admission is on, but no session is accepting admissions, so the form is not published.'
        : `Online admission is open for ${portal.sessionName}${
            portal.closesOn ? `, until ${formatDate(portal.closesOn)}` : ''
          }.`;

  return (
    <div
      className={cn(
        'space-y-2 border-t px-4 py-3 text-sm',
        live ? 'bg-success-subtle/50 text-success-strong' : 'bg-surface/60 text-muted-foreground',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {live ? (
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
        ) : (
          <Globe className="size-4 shrink-0" aria-hidden />
        )}
        <span className="min-w-0 flex-1">{message}</span>
        {/* Named for what it opens, and landing on it.

            It said "Configure steps" and went to the top of Admission setup —
            two wrongs at once. The sentence beside it is about the online form,
            not about the steps a record travels through, so somebody who read
            the message and pressed the link arrived on a different subject and
            had to find the seventh tab themselves. */}
        {canConfigure && (
          <Link
            href="/settings/admission-setup?tab=form"
            className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
          >
            <Settings2 className="size-3.5" aria-hidden />
            Online form settings
          </Link>
        )}
      </div>

      {/*
        Shown whether or not the form is currently published.

        A closed form still has an address, and the office needs it to check
        the page, to put it on next year's prospectus, and to hand to whoever
        is printing the banner in the fortnight before admissions open. The
        line above already says whether it is live, and the QR dialog says it
        again at the moment somebody is about to print a thousand copies.
      */}
      {portal.url && (
        <PortalLink url={portal.url} live={live} schoolName={portal.schoolName} />
      )}
    </div>
  );
}
