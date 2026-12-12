import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { DisciplineSeverity } from '@/types/database';

/**
 * The two pictures the Discipline module draws, and nothing else.
 *
 * Both are plain HTML — no chart library. A three-segment meter and a column of
 * six bars are boxes with a width and a height, and shipping a plotting runtime
 * to a server-rendered page to draw them would cost more than it draws. It also
 * keeps them server components, so a panel renders them without a client
 * boundary.
 *
 * Colour comes from `--severity-*` (see globals.css): one warm hue darkening
 * minor → moderate → major, so the rank survives greyscale and colour-blindness
 * and the reader never has to consult the legend to know which end is worse.
 */

const SEVERITY_FILL: Record<DisciplineSeverity, string> = {
  minor: 'bg-severity-minor',
  moderate: 'bg-severity-moderate',
  major: 'bg-severity-major',
};

const SEVERITY_LABEL: Record<DisciplineSeverity, string> = {
  minor: 'Minor',
  moderate: 'Moderate',
  major: 'Major / Severe',
};

const ORDER: DisciplineSeverity[] = ['minor', 'moderate', 'major'];

export interface SeverityCounts {
  minor: number;
  moderate: number;
  major: number;
}

/**
 * Severity mix as one bar — part-to-whole, which is the one thing three stat
 * tiles side by side cannot show: that 60 minor and 4 major is a different
 * school from 4 minor and 60 major, at a glance rather than after arithmetic.
 *
 * The segments are separated by a 2px gap in the surface colour rather than by
 * a stroke around each one: a border adds ink that is not data, and at this
 * height it thickens the small segments until they misstate their own share.
 */
export function SeverityMix({ counts, className }: { counts: SeverityCounts; className?: string }) {
  const total = counts.minor + counts.moderate + counts.major;

  return (
    <div className={cn('space-y-3', className)}>
      <div
        className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={
          total === 0
            ? 'No incidents to break down by severity'
            : ORDER.map((key) => `${SEVERITY_LABEL[key]}: ${counts[key]}`).join(', ')
        }
      >
        {total > 0 &&
          ORDER.map((key) =>
            counts[key] === 0 ? null : (
              <div
                key={key}
                className={cn('h-full first:rounded-l-full last:rounded-r-full', SEVERITY_FILL[key])}
                style={{ width: `${(counts[key] / total) * 100}%` }}
                title={`${SEVERITY_LABEL[key]} — ${formatNumber(counts[key])} of ${formatNumber(total)}`}
              />
            ),
          )}
      </div>

      {/* The legend is not optional: three segments of one ramp are ranked by
          colour but not named by it. */}
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
        {ORDER.map((key) => (
          <li key={key} className="flex items-center gap-1.5 text-xs">
            <span className={cn('size-2.5 shrink-0 rounded-[3px]', SEVERITY_FILL[key])} aria-hidden />
            <span className="text-muted-foreground">{SEVERITY_LABEL[key]}</span>
            <span className="font-semibold tabular-nums text-foreground">{formatNumber(counts[key])}</span>
            {total > 0 && (
              <span className="text-muted-foreground tabular-nums">
                ({Math.round((counts[key] / total) * 100)}%)
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface TrendBucket extends SeverityCounts {
  key: string;
  label: string;
  total: number;
}

/**
 * Monthly incident volume.
 *
 * One series, not three stacked: the question this answers is "is it getting
 * worse", and a stack of three answers it three times at once while making each
 * individual month harder to compare — only the bottom segment shares a
 * baseline, so the eye cannot rank the middle one. The severity split for every
 * month is directly below in the table, and in each column's own tooltip.
 *
 * One series also means no legend — the heading already names what is plotted —
 * and only the tallest column is labelled. A number on all six is chaos nobody
 * reads; the axis and the table carry the rest.
 */
export function IncidentTrendChart({ months }: { months: TrendBucket[] }) {
  const peak = Math.max(...months.map((month) => month.total), 0);
  // A flat zero would divide by zero; a peak of 1 would render as a full-height
  // bar and imply a scale that isn't there.
  const ceiling = Math.max(peak, 1);

  return (
    <figure className="space-y-3">
      <div className="flex items-end gap-3">
        {/* The axis carries the values that aren't directly labelled. Two ticks,
            not five: the table underneath is the precise reading. */}
        <div className="flex h-40 shrink-0 flex-col justify-between py-0 text-[0.6875rem] text-muted-foreground tabular-nums">
          <span>{formatNumber(ceiling)}</span>
          <span>0</span>
        </div>

        <div className="relative min-w-0 flex-1">
          <div className="flex h-40 items-end justify-between gap-2 border-b border-border">
            {months.map((month) => {
              const height = (month.total / ceiling) * 100;
              const isPeak = month.total === peak && peak > 0;

              return (
                <div key={month.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                  {isPeak && (
                    <span className="text-[0.6875rem] leading-none font-semibold tabular-nums text-foreground">
                      {formatNumber(month.total)}
                    </span>
                  )}
                  <div
                    className="dashboard-bar w-full max-w-6 rounded-t-md [--bar-color:var(--chart-1)] [--bar-direction:0deg] motion-safe:transition-[height] hover:opacity-90"
                    // A zero month still gets a hairline, so the reader can see
                    // it was measured and found empty rather than not measured.
                    style={{ height: month.total === 0 ? '2px' : `max(4px, ${height}%)` }}
                    title={`${month.label} — ${formatNumber(month.total)} incident(s): ${month.minor} minor, ${month.moderate} moderate, ${month.major} major`}
                  />
                </div>
              );
            })}
          </div>

          <div className="mt-2 flex justify-between gap-2">
            {months.map((month) => (
              <span
                key={month.key}
                className="min-w-0 flex-1 truncate text-center text-[0.6875rem] text-muted-foreground"
              >
                {month.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </figure>
  );
}
