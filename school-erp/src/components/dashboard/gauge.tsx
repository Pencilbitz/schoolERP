import { cn } from '@/lib/utils';
import { STATUS, vizColor, type VizSlot } from './palette';

/**
 * A dial: one ratio against a target, read as a needle on a coloured arc.
 *
 * ── What it is for, and what it is not ──────────────────────────────────────
 * The same information as `Meter`, drawn as an instrument. A meter is the
 * better comparison — a row of bars can be read against each other and a row of
 * dials cannot — so this is deliberately the *headline* form: one dial at the
 * top of a page, for the single figure the school is steering by, with meters
 * underneath for everything that has to be compared.
 *
 * ── The bands are the point ────────────────────────────────────────────────
 * A needle alone says "95" and not "is 95 good". The four bands are the
 * reserved status ramp, so the reading is coloured by the same vocabulary the
 * rest of the app uses for state, and `invert` flips them for a scale where
 * high is the bad end — a quota spent, not a target met.
 *
 * ── Why it is drawn at a fixed size ────────────────────────────────────────
 * Unlike `TrendArea` this has no axis text to keep legible, so a plain viewBox
 * scales honestly: the tick labels are drawn in SVG units and shrink with the
 * dial, which is what you want for a shape whose whole job is one glance. It
 * stays a server component as a result — nothing measures, so nothing needs the
 * client.
 */

interface GaugeProps {
  value: number;
  /** The full-scale reading. Values past it pin the needle and are still stated. */
  max: number;
  /** How the tick numbers and the centre reading are written. */
  format: (value: number) => string;
  /** Named under the hub — what is being measured. */
  label?: string;
  /** True when a HIGH reading is the bad one (a quota), rather than the good one. */
  invert?: boolean;
  /** Tick labels around the rim. 0 draws a clean arc with no numbers. */
  ticks?: number;
  className?: string;
}

/** Where each band starts, as a fraction of full scale. Four equal quarters. */
const BANDS: { from: number; to: number; slot: VizSlot }[] = [
  { from: 0, to: 0.25, slot: STATUS.critical },
  { from: 0.25, to: 0.5, slot: STATUS.serious },
  { from: 0.5, to: 0.75, slot: STATUS.warning },
  { from: 0.75, to: 1, slot: STATUS.good },
];

/* The dial's own coordinate space. Everything below is in these units. */
const W = 240;
const H = 148;
const CX = W / 2;
const CY = 132;
const R = 96;
const THICKNESS = 18;

/** A point on the dial's arc. `t` runs 0 (left) to 1 (right). */
function polar(t: number, radius: number): [number, number] {
  const angle = Math.PI * (1 - Math.min(1, Math.max(0, t)));
  return [CX + radius * Math.cos(angle), CY - radius * Math.sin(angle)];
}

/** The stroked path of one band, drawn along the arc's centre line. */
function band(from: number, to: number): string {
  const [x0, y0] = polar(from, R);
  const [x1, y1] = polar(to, R);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${R} ${R} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export function Gauge({
  value,
  max,
  format,
  label,
  invert = false,
  ticks = 6,
  className,
}: GaugeProps) {
  const safeMax = max > 0 ? max : 1;
  const raw = Number.isFinite(value) ? Math.max(0, value) : 0;
  const t = Math.min(1, raw / safeMax);

  // The needle is pinned at full scale but the reading is not, so a school that
  // has collected 130% of demand sees a pinned needle and the real number.
  const overrun = raw > safeMax;

  const bands = invert ? [...BANDS].reverse().map((b, i) => ({ ...BANDS[i], slot: b.slot })) : BANDS;

  // The needle stops well inside the tick ring. At full scale it lies flat
  // along the right-hand radius, exactly where the last tick label sits, and a
  // needle drawn over its own scale is unreadable at both ends.
  const [nx, ny] = polar(t, R - THICKNESS - 30);
  const tickMarks = ticks > 1 ? Array.from({ length: ticks }, (_, i) => i / (ticks - 1)) : [];

  return (
    <div className={cn('flex flex-col items-center', className)}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full max-w-[240px]"
        role="img"
        aria-label={`${label ? `${label}: ` : ''}${format(raw)} of ${format(safeMax)}`}
      >
        {/* The track, so the unfilled end of the scale still reads as a dial. */}
        <path
          d={band(0, 1)}
          fill="none"
          stroke="color-mix(in oklab, var(--border) 70%, transparent)"
          strokeWidth={THICKNESS}
          strokeLinecap="round"
        />

        {bands.map((segment) => (
          <path
            key={segment.from}
            d={band(segment.from, segment.to)}
            fill="none"
            stroke={vizColor(segment.slot)}
            strokeWidth={THICKNESS}
            /* Butt caps between bands and round only at the two ends, so the
               ramp reads as one continuous scale rather than four lozenges. */
            strokeLinecap={segment.from === 0 || segment.to === 1 ? 'round' : 'butt'}
          />
        ))}

        {tickMarks.map((mark) => {
          const [tx, ty] = polar(mark, R - THICKNESS - 11);
          return (
            <text
              key={mark}
              x={tx}
              y={ty}
              textAnchor="middle"
              dominantBaseline="middle"
              className="fill-muted-foreground"
              style={{ fontSize: 9 }}
            >
              {format(mark * safeMax)}
            </text>
          );
        })}

        {/* The needle, drawn last so it sits over the bands it points into. */}
        <line
          x1={CX}
          y1={CY}
          x2={nx}
          y2={ny}
          stroke="var(--foreground)"
          strokeWidth={3}
          strokeLinecap="round"
        />
        <circle cx={CX} cy={CY} r={7} fill="var(--foreground)" />
        <circle cx={CX} cy={CY} r={3} fill="var(--glass-well)" />
      </svg>

      {label && (
        <p className="-mt-1 text-center text-xs font-medium text-muted-foreground">
          {label}
          {overrun && (
            <span className="block text-[0.6875rem]">
              Needle pinned at {format(safeMax)}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
