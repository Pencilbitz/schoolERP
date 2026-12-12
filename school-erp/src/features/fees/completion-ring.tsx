import { cn } from '@/lib/utils';

/**
 * How much of a structure has been priced.
 *
 * A ring rather than a bar because these sit on cards in a grid, and a grid of
 * bars reads as a table nobody aligned. The number is inside it: a ring alone
 * asks the reader to estimate an angle, which is exactly the judgement a
 * percentage exists to spare them.
 *
 * Rendered as inline SVG with no client JavaScript — it is a static figure, and
 * shipping a charting library to draw one circle would cost more than the
 * screen it decorates.
 */
export function CompletionRing({
  percent,
  className,
  tone = 'default',
  size = 'md',
}: {
  percent: number;
  className?: string;
  /** `inverse` sits on a filled tile, where the track has to be the tile. */
  tone?: 'default' | 'inverse';
  /**
   * `sm` is the one that sits beside a card title rather than filling a block
   * above it — the grids that used to give this figure a 140px panel of its own
   * now put it in the card's action slot, where it is a fact about the class
   * rather than the loudest thing in the grid.
   */
  size?: 'sm' | 'md';
}) {
  const safe = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = 34;
  const circumference = 2 * Math.PI * radius;

  return (
    <span className={cn('relative inline-flex items-center justify-center', className)}>
      <svg
        viewBox="0 0 80 80"
        className={cn('-rotate-90', size === 'sm' ? 'size-12' : 'size-20')}
        aria-hidden
        focusable="false"
      >
        <circle
          cx="40"
          cy="40"
          r={radius}
          fill="none"
          strokeWidth="4"
          className={tone === 'inverse' ? 'stroke-current opacity-35' : 'stroke-border'}
        />
        <circle
          cx="40"
          cy="40"
          r={radius}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - safe / 100)}
          className={tone === 'inverse' ? 'stroke-current' : 'stroke-success'}
        />
      </svg>
      <span
        className={cn(
          'absolute font-semibold tabular-nums',
          size === 'sm' ? 'text-[0.7rem]' : 'text-lg',
        )}
      >
        {safe}%
      </span>
    </span>
  );
}
