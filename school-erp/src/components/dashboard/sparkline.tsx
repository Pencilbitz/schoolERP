import { CHROME, DE_EMPHASIS, SINGLE_SERIES, vizColor, type VizSlot } from './palette';

/**
 * The trend line inside a stat tile.
 *
 * Deliberately axis-less and label-less. A sparkline's job is shape — rising,
 * falling, spiky, flat — and the number it belongs to is already the largest
 * thing in the tile. Adding ticks to a 28px-tall plot produces two illegible
 * things instead of one legible one; the exact figures live in the module's own
 * report, which the tile links to.
 *
 * History is drawn in the de-emphasis grey and only the current point takes the
 * accent, so the eye lands on "where it is now" and reads the run-up as context.
 * That is the stat-tile contract, not a stylistic choice.
 *
 * No hooks, so it renders on the server inside a server page and inside a client
 * tile without a second copy.
 */

interface SparklineProps {
  /** Oldest first. Fewer than two points draws nothing — one dot is not a trend. */
  values: number[];
  /** The accent for the final point. Defaults to categorical slot 1. */
  slot?: VizSlot;
  /** Describes the shape for a screen reader; the tile's value carries the number. */
  label: string;
  className?: string;
  height?: number;
  /**
   * Drawn at real pixel size, never scaled by CSS. A sparkline stretched to fit
   * its box takes its 1.5px stroke and its end marker with it, so the same
   * component reads as a hairline in one tile and a felt-tip in the next.
   */
  width?: number;
}

export function Sparkline({
  values,
  slot = SINGLE_SERIES,
  label,
  className,
  height = 30,
  width = 96,
}: SparklineProps) {
  if (values.length < 2) return null;

  const pad = 3.5; // half the end-marker plus its ring, so nothing clips
  const min = Math.min(...values);
  const max = Math.max(...values);
  // A flat run has no range to scale against; centre it rather than divide by nought.
  const span = max - min || 1;
  const stepX = (width - pad * 2) / (values.length - 1);

  const points = values.map((value, index) => {
    const x = pad + index * stepX;
    const y =
      max === min
        ? height / 2
        : height - pad - ((value - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });

  const path = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`).join(' ');
  const [lastX, lastY] = points[points.length - 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={className}
      role="img"
      aria-label={label}
    >
      {/* Drawn at its intrinsic size and never stretched. A sparkline squeezed by
          a flex parent turns its end marker into an ellipse and its 2px stroke
          into a wedge, so the tile gives it a fixed slot instead. */}
      <path
        d={path}
        fill="none"
        stroke={vizColor(DE_EMPHASIS)}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* The current point: an 8px marker with a 2px ring in the well colour, so
          it stays legible where it lands on top of the line. */}
      <circle cx={lastX} cy={lastY} r={4} fill={vizColor(slot)} stroke={CHROME.well} strokeWidth={2} />
    </svg>
  );
}
