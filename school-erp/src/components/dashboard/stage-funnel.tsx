import Link from 'next/link';
import type { AppIcon } from '@/components/icon-set';

import { cn } from '@/lib/utils';
import { ordinalRamp, vizColor } from './palette';

/**
 * A pipeline drawn as a funnel that actually narrows.
 *
 * ── Why this exists beside `Funnel` ───────────────────────────────────────
 * `Funnel` is a bar list in pipeline order: every row is the same height and
 * the same width, and the share is carried by a fill. It reads precisely, it
 * stacks anywhere, and it is the right mark whenever the numbers matter more
 * than the shape — which is most of the time.
 *
 * This is the other case: the headline pipeline on a landing page, where the
 * first thing somebody should see is HOW MUCH is lost between the top and the
 * bottom. A row that is physically narrower than the one above it says that
 * before a single figure is read; a bar of the same width with a shorter fill
 * does not.
 *
 * ── What the taper is measured on ─────────────────────────────────────────
 * Row width is the stage's share of the FIRST stage, floored so a stage with
 * one applicant in it is still a readable row rather than a sliver. That floor
 * is a real distortion and it is why every row states its own count and share
 * in full: the shape is the headline, the text is the record, and nothing here
 * is reachable by measuring the shape alone.
 *
 * ── The glyphs ────────────────────────────────────────────────────────────
 * One per stage, and they are the caller's — an enquiry is a magnifier, a
 * confirmation is a tick. They make the stages findable without reading, which
 * is the whole point of a funnel somebody looks at every morning. Omit them and
 * the rows still work.
 *
 * A server component: arithmetic and divs.
 */

export interface StageRow {
  label: string;
  value: number;
  href?: string;
  icon?: AppIcon;
}

interface StageFunnelProps {
  /** In pipeline order, widest first. The order IS the data. */
  stages: StageRow[];
  format: (value: number) => string;
  /**
   * What each row is a share of. Defaults to the first stage — every later
   * stage is a fraction of what came IN, never of the stage before it, so
   * "38% reached evaluation" is comparable across years.
   */
  baseline?: number;
  className?: string;
}

/**
 * The narrowest a row may be drawn, as a percentage of the card.
 *
 * Below about a third, the row cannot hold its own label and count and the
 * funnel becomes a picture with a legend. A pipeline that has genuinely
 * collapsed to 2% is still reported as 2% in the text on that row.
 */
const FLOOR = 34;

export function StageFunnel({ stages, format, baseline, className }: StageFunnelProps) {
  if (stages.length === 0) return null;

  const base = baseline ?? stages[0].value;
  const ramp = ordinalRamp(stages.length);

  return (
    <ol className={cn('space-y-1.5', className)}>
      {stages.map((stage, index) => {
        const share = base > 0 ? (stage.value / base) * 100 : 0;
        const width = Math.max(FLOOR, Math.min(100, share));
        const colour = vizColor(ramp[index]);
        const Icon = stage.icon;

        const row = (
          <div
            className={cn(
              'group/stage relative mx-auto flex items-center gap-3 rounded-lg px-3.5 py-2.5',
              'transition-[filter] duration-200',
              stage.href && 'hover:brightness-110',
            )}
            style={{ width: `${width}%`, backgroundColor: colour }}
          >
            {Icon && (
              <span
                aria-hidden
                className="flex size-7 shrink-0 items-center justify-center rounded-md bg-white/25"
              >
                {/* White on every band: the ramp runs light to dark, so a
                    token-coloured glyph would be legible at one end of the
                    funnel and invisible at the other. */}
                <Icon className="size-4 text-white" />
              </span>
            )}

            <span className="min-w-0 flex-1 truncate text-sm font-medium text-white">
              {stage.label}
            </span>

            <span className="flex shrink-0 items-baseline gap-2">
              <span className="text-sm font-semibold text-white tabular-nums">
                {format(stage.value)}
              </span>
              {/* The first stage is the denominator, so "100%" on it would be
                  a tautology dressed as a finding. */}
              <span className="w-9 text-right text-xs text-white/75 tabular-nums">
                {index === 0 ? '—' : `${Math.round(share)}%`}
              </span>
            </span>
          </div>
        );

        return (
          <li key={stage.label}>
            {stage.href ? (
              <Link
                href={stage.href}
                prefetch={false}
                className="block rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
                aria-label={`${stage.label}: ${format(stage.value)}`}
              >
                {row}
              </Link>
            ) : (
              row
            )}
          </li>
        );
      })}
    </ol>
  );
}
