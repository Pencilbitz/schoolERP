import { cn } from '@/lib/utils';

/**
 * The month's attendance as a ring.
 *
 * ── Why a ring and not the number alone ────────────────────────────────────
 * "92%" is a figure a parent has to hold against a scale they do not have: is
 * that the class average, is it a problem, how far off is full? The ring answers
 * all three at a glance — a nearly closed circle reads as "fine" before the
 * digits are read at all, and a visibly open one reads as "look at this".
 *
 * ── Plain SVG, no library ──────────────────────────────────────────────────
 * One arc of one value does not need a charting runtime, and the portal's first
 * paint is the last place to spend one. The arc is a stroked circle with a
 * dash pattern: `stroke-dasharray` is the whole circumference, and the offset
 * is the fraction left undrawn — which is why the `-rotate-90` is on the group
 * rather than the circle, so the arc begins at twelve o'clock rather than at
 * three.
 *
 * The colours are the six tone tokens the rest of the shell uses, so the ring
 * is the same green as the Attendance tile the family tapped to get here, and
 * it follows a school's saved theme instead of a literal.
 */
export function AttendanceRing({
  percent,
  className,
}: {
  /** Null when the register has nothing marked yet — the ring draws empty. */
  percent: number | null;
  className?: string;
}) {
  const RADIUS = 52;
  const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
  const value = percent === null ? 0 : Math.max(0, Math.min(100, percent));

  /* A 100% ring with a round cap laps itself and shows a seam where the head
     overlaps the tail. Nothing to clamp for at 0 — the arc is not drawn. */
  const offset = CIRCUMFERENCE * (1 - value / 100);

  return (
    <div className={cn('relative size-32 shrink-0', className)}>
      <svg viewBox="0 0 120 120" className="size-full" role="presentation">
        <g className="origin-center -rotate-90">
          <circle
            cx="60"
            cy="60"
            r={RADIUS}
            fill="none"
            strokeWidth="12"
            className="stroke-muted"
          />
          {value > 0 && (
            <circle
              cx="60"
              cy="60"
              r={RADIUS}
              fill="none"
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={offset}
              className="stroke-current text-success-strong"
            />
          )}
        </g>
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl font-bold tabular-nums">
          {percent === null ? '—' : `${percent}%`}
        </span>
        <span className="text-xs text-muted-foreground">Present</span>
      </div>
    </div>
  );
}
