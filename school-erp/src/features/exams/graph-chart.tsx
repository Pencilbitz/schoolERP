import { vizColor } from '@/components/dashboard/palette';
import type { DrawnGraph, GraphPoint } from '@/features/exams/graph-data';
import { EXAM_GRAPH_SERIES_LABELS } from '@/features/exams/graph-schema';
import { GRAPH_SERIES_SLOT, SeriesKey } from '@/features/exams/graph-shape';
import { cn } from '@/lib/utils';
import type { ExamGraphChartType, ExamGraphSeries } from '@/types/database';

/**
 * A saved definition, drawn.
 *
 * ── One palette, and the slot follows the SERIES ───────────────────────────
 * The four series are fixed and named, so each one owns a slot for ever: the
 * child is always blue, the average always orange. A graph that drops the
 * highest and lowest must not repaint the two that remain — a head comparing
 * two classes side by side reads the colours before the legend, and a palette
 * that renumbers itself when a series is switched off makes that reading a
 * lie. The map lives in `graph-shape.tsx`, because the list draws the same
 * colours in its thumbnails and the builder beside its tick boxes.
 *
 * ── Why the columns are CSS and only the line is SVG ───────────────────────
 * A rectangle laid out as a flex child with a percentage height is responsive
 * for free and keeps its labels at a real font size at any panel width. A line
 * is a path between points and genuinely needs geometry — so the polyline is
 * an SVG scaled by `preserveAspectRatio="none"`, with `non-scaling-stroke` so
 * the distortion never reaches the ink, and the dots and labels are HTML
 * positioned in percentages on top of it. Everything stays a server component:
 * no measuring, no hook, no flash of a chart at the wrong size.
 *
 * ── Why the axis names are ON the axes ────────────────────────────────────
 * They used to be a "Subjects · Percentage" line under the legend, which is
 * the one place a reader does not look while reading a column. The y name runs
 * up the side of the plot and the x name sits under its ticks, so a screenshot
 * of this panel pasted into a staff message is still labelled.
 */

interface ExamGraphChartProps {
  chart: ExamGraphChartType;
  data: DrawnGraph;
  xLabel: string;
  yLabel: string;
  /** Named in the legend and the tooltip in place of "The child". */
  studentName?: string | null;
  height?: number;
  className?: string;
}

/** A round number at or above `value`, so the axis reads in whole steps. */
function niceCeiling(value: number): number {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalised = value / magnitude;
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return step * magnitude;
}

export function ExamGraphChart({
  chart,
  data,
  xLabel,
  yLabel,
  studentName,
  height = 280,
  className,
}: ExamGraphChartProps) {
  const { points, series, unit } = data;

  if (points.length === 0 || series.length === 0) return null;

  const label = (name: ExamGraphSeries) =>
    name === 'student' && studentName ? studentName : EXAM_GRAPH_SERIES_LABELS[name];

  const format = (value: number) =>
    unit === 'percent'
      ? `${Number.isInteger(value) ? value : value.toFixed(1)}%`
      : value.toLocaleString('en-IN', { maximumFractionDigits: 1 });

  const highest = Math.max(
    0,
    ...points.flatMap((point) => series.map((name) => point.values[name] ?? 0)),
  );
  // A percentage axis stops at a hundred whatever the marks did; anything else
  // takes the next round number above the tallest mark. Both start at zero — a
  // truncated axis multiplies every difference by the truncation.
  const max = unit === 'percent' ? Math.max(100, niceCeiling(highest)) : niceCeiling(highest);

  // Quarters. Thirds were cheaper to write and gave a percentage axis reading
  // 0 · 33 · 67 · 100, which nobody has ever ruled a graph in.
  const gridlines = [1, 0.75, 0.5, 0.25, 0];

  return (
    <figure className={cn('space-y-3', className)}>
      <figcaption className="sr-only">
        {yLabel} by {xLabel}, showing {series.map(label).join(', ')}.
      </figcaption>

      {chart === 'bar' ? (
        <HorizontalBars
          points={points}
          series={series}
          max={max}
          format={format}
          label={label}
          rowsLabel={xLabel}
          valueLabel={yLabel}
        />
      ) : (
        <div className="flex gap-2">
          {yLabel && (
            <span
              className="hidden shrink-0 items-center justify-center text-[0.6875rem] font-medium text-muted-foreground sm:flex"
              style={{ height, writingMode: 'vertical-rl', transform: 'rotate(180deg)' }}
            >
              {yLabel}
            </span>
          )}

          <div
            className="flex w-12 shrink-0 flex-col justify-between text-right text-[0.6875rem] text-muted-foreground tabular-nums"
            style={{ height }}
            aria-hidden
          >
            {gridlines.map((fraction) => (
              <span
                key={fraction}
                className="-translate-y-1/2 first:translate-y-0 last:-translate-y-full"
              >
                {format(max * fraction)}
              </span>
            ))}
          </div>

          <div className="min-w-0 flex-1">
            <div className="relative" style={{ height }}>
              <div className="absolute inset-0 flex flex-col justify-between" aria-hidden>
                {gridlines.map((fraction) => (
                  <div
                    key={fraction}
                    className={cn(
                      'h-px w-full',
                      fraction === 0 ? 'bg-[var(--input)]' : 'bg-border/60',
                    )}
                  />
                ))}
              </div>

              {chart === 'line' ? (
                <LinePlot points={points} series={series} max={max} format={format} label={label} />
              ) : (
                <Columns points={points} series={series} max={max} format={format} label={label} />
              )}
            </div>

            <div className="mt-2 flex justify-around gap-1">
              {points.map((point) => (
                <span
                  key={point.label}
                  className="min-w-0 flex-1 truncate text-center text-[0.6875rem] text-muted-foreground"
                  title={point.label}
                >
                  {point.label}
                </span>
              ))}
            </div>

            {xLabel && (
              <p className="mt-1 text-center text-[0.6875rem] font-medium text-muted-foreground">
                {xLabel}
              </p>
            )}
          </div>
        </div>
      )}

      <SeriesKey series={series} chart={chart} studentName={studentName} />

      {/*
        The numbers themselves, always reachable. The palette passes every
        colour-vision check but warns on contrast against a near-white ground,
        and that warning obligates relief: no figure in this chart may be
        readable only by matching a colour to a legend.
      */}
      <details className="rounded-card border border-border bg-surface/60 px-3 py-2 text-sm">
        <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
          The figures behind this graph
        </summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[24rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th scope="col" className="py-1 pr-3 font-medium">
                  {xLabel}
                </th>
                {series.map((name) => (
                  <th key={name} scope="col" className="py-1 pr-3 text-right font-medium">
                    {label(name)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {points.map((point) => (
                <tr key={point.label} className="border-b border-border/60 last:border-0">
                  <th scope="row" className="py-1 pr-3 text-left font-normal">
                    {point.label}
                  </th>
                  {series.map((name) => (
                    <td key={name} className="py-1 pr-3 text-right tabular-nums">
                      {point.values[name] == null ? '—' : format(point.values[name]!)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

interface PlotProps {
  points: GraphPoint[];
  series: ExamGraphSeries[];
  max: number;
  format: (value: number) => string;
  label: (name: ExamGraphSeries) => string;
}

/** Grouped columns — one group per x position, one bar per series. */
function Columns({ points, series, max, format, label }: PlotProps) {
  // A value on every bar is noise; a value on none of them is a puzzle. The
  // cut-off is where the labels would start to collide.
  const showValues = points.length * series.length <= 12;

  return (
    <div className="relative flex h-full items-end justify-around gap-2">
      {points.map((point) => (
        <div
          key={point.label}
          className="flex h-full min-w-0 flex-1 items-end justify-center gap-0.5 rounded-sm transition-colors hover:bg-muted/40"
        >
          {series.map((name) => {
            const value = point.values[name];
            const title = `${point.label} · ${label(name)}: ${value == null ? 'no result' : format(value)}`;
            return (
              <div
                key={name}
                className="flex h-full min-w-0 max-w-8 flex-1 flex-col justify-end"
                title={title}
              >
                {showValues && value != null && (
                  <span className="mb-0.5 text-center text-[0.625rem] text-muted-foreground tabular-nums">
                    {format(value)}
                  </span>
                )}
                <div
                  className="w-full rounded-t-[4px] transition-[filter] hover:brightness-110"
                  style={{
                    height: `${value == null || max === 0 ? 0 : (value / max) * 100}%`,
                    background: vizColor(GRAPH_SERIES_SLOT[name]),
                  }}
                />
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * A line per series.
 *
 * The polyline lives in a `0 0 100 100` box stretched to the plot, so a point
 * is placed by percentage and nothing has to be measured. `non-scaling-stroke`
 * keeps the 2px line 2px however far the box was stretched, and the dots are
 * HTML — an 8px marker with a 2px ring in the surface colour, so two series
 * crossing read as two marks rather than one.
 */
function LinePlot({ points, series, max, format, label }: PlotProps) {
  /*
    The CENTRE of the column this point belongs to, not the edge of the plot.
    Spreading the points from 0% to 100% is the obvious spelling and it is
    wrong twice: the first and last markers are half outside the plot, and the
    x-axis labels underneath — which are laid out as equal columns, exactly as
    they are for the column chart — no longer sit under their own points.
  */
  const x = (index: number) => ((index + 0.5) / points.length) * 100;
  const y = (value: number) => 100 - (max === 0 ? 0 : (value / max) * 100);

  return (
    <div className="absolute inset-0">
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden
      >
        {series.map((name) => {
          const drawn = points
            .map((point, index) => ({ value: point.values[name], index }))
            .filter((entry) => entry.value != null);
          if (drawn.length < 2) return null;
          return (
            <polyline
              key={name}
              points={drawn.map((entry) => `${x(entry.index)},${y(entry.value!)}`).join(' ')}
              fill="none"
              stroke={vizColor(GRAPH_SERIES_SLOT[name])}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>

      {series.map((name) =>
        points.map((point, index) => {
          const value = point.values[name];
          if (value == null) return null;
          return (
            <span
              key={`${name}-${point.label}`}
              className="absolute size-2 -translate-x-1/2 translate-y-1/2 rounded-full ring-2 ring-[var(--surface)]"
              style={{
                left: `${x(index)}%`,
                bottom: `${100 - y(value)}%`,
                background: vizColor(GRAPH_SERIES_SLOT[name]),
              }}
              title={`${point.label} · ${label(name)}: ${format(value)}`}
            />
          );
        }),
      )}
    </div>
  );
}

/**
 * Bars lying on their side — the shape with room for long subject names.
 *
 * The track behind each bar is the whole axis, so a short bar still says what
 * it is short OF, and the figure is printed at the end of every row: this
 * shape is chosen when the names are long, which is exactly when a reader is
 * scanning names rather than counting gridlines.
 */
function HorizontalBars({
  points,
  series,
  max,
  format,
  label,
  rowsLabel,
  valueLabel,
}: PlotProps & { rowsLabel: string; valueLabel: string }) {
  return (
    <div className="space-y-2">
      {rowsLabel && (
        <p className="text-[0.6875rem] font-medium text-muted-foreground">{rowsLabel}</p>
      )}
      {points.map((point) => (
        <div key={point.label} className="rounded-card px-2 py-1.5 transition-colors odd:bg-muted/25">
          <div className="flex items-baseline justify-between gap-3">
            <span className="truncate text-sm font-medium">{point.label}</span>
          </div>
          <div className="mt-1 space-y-1">
            {series.map((name) => {
              const value = point.values[name];
              return (
                <div
                  key={name}
                  className="flex items-center gap-2"
                  title={`${point.label} · ${label(name)}: ${value == null ? 'no result' : format(value)}`}
                >
                  <span className="w-24 shrink-0 truncate text-[0.6875rem] text-muted-foreground">
                    {label(name)}
                  </span>
                  <div className="h-2.5 min-w-0 flex-1 rounded-[4px] bg-border/40">
                    <div
                      className="h-full rounded-[4px]"
                      style={{
                        width: `${value == null || max === 0 ? 0 : (value / max) * 100}%`,
                        background: vizColor(GRAPH_SERIES_SLOT[name]),
                      }}
                    />
                  </div>
                  <span className="w-16 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                    {value == null ? '—' : format(value)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div className="flex items-center gap-2 border-t border-border pt-1.5 text-[0.6875rem] text-muted-foreground">
        <span className="w-24 shrink-0" aria-hidden />
        <span className="flex min-w-0 flex-1 justify-between tabular-nums">
          <span>{format(0)}</span>
          <span className="font-medium">{valueLabel}</span>
          <span>{format(max)}</span>
        </span>
        <span className="w-16 shrink-0" aria-hidden />
      </div>
    </div>
  );
}
