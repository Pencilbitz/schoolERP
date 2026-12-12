import Link from 'next/link';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';
import { CHROME, STATUS, vizColor, type VizSlot } from './palette';

/**
 * One figure, drawn as a ring against the whole it is part of.
 *
 * ── Why the kit needed this beside `Meter`, `Gauge` and `Donut` ────────────
 * Those three each answer a different question and none of them answers this
 * one. `Meter` is a bar and reads well in a stack, but a column of six bars is
 * a chart of nothing in particular — it has no shape the eye can take in at a
 * glance. `Gauge` is a dial for the ONE reading a panel leads on, and putting
 * four of them on a card is four leads and therefore none. `Donut` splits a
 * whole into parts; it cannot show four unrelated figures.
 *
 * A ring row is for exactly that case: three or four facts that belong
 * together, each of which is a fraction of its own whole. Vehicles active out
 * of vehicles owned, riders out of seats, members out of borrowers. The ring
 * carries the proportion, the centre carries the number, and the reader gets
 * both without reading a single label first.
 *
 * ── Colour says the state, never the identity ──────────────────────────────
 * The arc is coloured by SEVERITY — the same three bands `Meter` uses, and the
 * reserved status palette rather than the categorical one. Four rings on a card
 * are not four series, so they must not wear series colours; what differs
 * between them is how they are doing, which is exactly what status colour is
 * for. `invert` flips the bands for a figure where high is the problem.
 *
 * ── Everything is legible without the arc ──────────────────────────────────
 * The number is in the middle, the whole is under the label, and the accessible
 * name states both. Nothing here is reachable only by judging an angle or
 * matching a colour — the same obligation the rest of this kit carries.
 *
 * A server component: arithmetic and two circles.
 */

type Severity = 'good' | 'warn' | 'bad';

const ARC: Record<Severity, VizSlot> = {
  good: STATUS.good,
  warn: STATUS.warning,
  bad: STATUS.critical,
};

const INK: Record<Severity, string> = {
  good: 'text-success-strong',
  warn: 'text-warning-strong',
  bad: 'text-destructive',
};

/** Same three steps as `Meter`, so a bar and a ring never disagree about a figure. */
function severityOf(ratio: number, invert: boolean): Severity {
  const pressure = invert ? ratio : 1 - ratio;
  if (pressure >= 0.7) return 'bad';
  if (pressure >= 0.35) return 'warn';
  return 'good';
}

export interface RingStatProps {
  label: string;
  /** What goes in the hole. Pre-formatted — the ring does not guess a unit. */
  display: ReactNode;
  /** The part. Used for the arc and for the accessible name. */
  value: number;
  /**
   * The whole the part is measured against.
   *
   * Omit it and the ring draws full with no severity colour: some figures have
   * no denominator (a month's fuel bill), and an arc that invented one would be
   * the worst kind of chart — a proportion of nothing, drawn convincingly.
   */
  max?: number | null;
  /** One line under the label, usually naming the whole: "of 24 buses". */
  caption?: ReactNode;
  /** True when a HIGH reading is the problem — flips the severity bands. */
  invert?: boolean;
  href?: string;
  size?: number;
}

export function RingStat({
  label,
  display,
  value,
  max = null,
  caption,
  invert = false,
  href,
  size = 84,
}: RingStatProps) {
  const hasWhole = typeof max === 'number' && Number.isFinite(max) && max > 0;
  const raw = Number.isFinite(value) ? Math.max(0, value) : 0;
  const ratio = hasWhole ? Math.min(1, raw / max) : 1;
  const severity = hasWhole ? severityOf(ratio, invert) : null;

  const stroke = Math.max(7, Math.round(size * 0.11));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

  const body = (
    <>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg
          viewBox={`0 0 ${size} ${size}`}
          width={size}
          height={size}
          /* Twelve o'clock, not three — a ring that starts on the right reads
             as having been rotated by accident. */
          style={{ transform: 'rotate(-90deg)' }}
          role="img"
          aria-label={
            hasWhole
              ? `${label}: ${Math.round(ratio * 100)}% — ${raw} of ${max}`
              : `${label}: ${raw}`
          }
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={CHROME.grid}
            strokeWidth={stroke}
          />
          {/* Nothing is drawn at nought.

              A zero-length arc with a round cap is not invisible — SVG renders
              the two caps on top of each other as a dot, so a ring reading
              "0 of 144" came out with a small coloured mark at twelve o'clock
              that looks exactly like a sliver of progress. The one figure this
              mark must never overstate is the one that is zero.

              The cap squares off for a very short arc too, for the same reason
              at a smaller scale: at 1%, two round caps are most of the mark's
              length, and the arc reads as two or three times what it is. */}
          {ratio > 0 && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={severity ? vizColor(ARC[severity]) : 'var(--primary)'}
              strokeWidth={stroke}
              strokeDasharray={`${ratio * circumference} ${circumference}`}
              strokeLinecap={ratio >= 0.04 ? 'round' : 'butt'}
            />
          )}
        </svg>

        {/* The reading, level in the hole. `inset-0` + grid rather than a
            translate, so a two-character figure and a six-character one sit at
            the same height. */}
        <span className="absolute inset-0 grid place-items-center px-1.5">
          <span
            className={cn(
              'truncate text-center text-sm font-semibold tabular-nums',
              severity ? INK[severity] : 'text-foreground',
            )}
          >
            {display}
          </span>
        </span>
      </div>

      <span className="min-w-0 text-center">
        <span className="block truncate text-xs font-medium">{label}</span>
        {caption && (
          <span className="block truncate text-[0.6875rem] text-muted-foreground tabular-nums">
            {caption}
          </span>
        )}
      </span>
    </>
  );

  if (!href) {
    return <div className="flex min-w-0 flex-col items-center gap-2">{body}</div>;
  }

  return (
    <Link
      href={href}
      prefetch={false}
      className={cn(
        'flex min-w-0 flex-col items-center gap-2 rounded-xl px-1 py-1.5 transition-colors',
        'hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
      )}
    >
      {body}
    </Link>
  );
}

/**
 * A row of rings.
 *
 * Two on a phone and up to four across, because three rings wrapping to
 * "two and one" reads as a rendering fault rather than as a layout. Past four
 * the rings are too small to carry a figure and the panel wants a bar list.
 */
export function RingRow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid grid-cols-2 gap-x-2 gap-y-4 sm:grid-cols-3 2xl:grid-fill-3', className)}>
      {children}
    </div>
  );
}
