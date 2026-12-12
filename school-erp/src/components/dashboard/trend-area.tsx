'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';
import { CHROME, SINGLE_SERIES, vizColor, type VizSlot } from './palette';
import { formatValue, type ValueFormat } from './value-format';

export interface TrendPoint {
  /** The x label — a month, a day, a class. Shown on the axis and in the tooltip. */
  label: string;
  value: number;
}

interface TrendAreaProps {
  data: TrendPoint[];
  /**
   * How a value reads. A NAME rather than a function — this is a client
   * component and a formatter cannot cross that boundary. See
   * `value-format.ts`.
   */
  format: ValueFormat;
  /** What is plotted. Stands in for a legend — one series needs no legend box. */
  measure: string;
  slot?: VizSlot;
  height?: number;
  className?: string;
}

/**
 * One series over time: a 2px line over a 10% wash of its own hue.
 *
 * ── Why it measures itself instead of scaling a viewBox ──────────────────────
 * The obvious way to make an SVG chart responsive is a fixed viewBox and
 * `width: 100%`. It also ruins the chart: uniform scaling shrinks the axis text
 * with the plot, so the same component is unreadable in a third-width panel and
 * bloated in a full-width one, and `preserveAspectRatio="none"` instead stretches
 * the end marker into an ellipse. So the plot is measured once and drawn at real
 * pixel size — text stays 11px whatever the panel does.
 *
 * ── One axis, always ────────────────────────────────────────────────────────
 * There is deliberately no second series and no second scale. Two measures of
 * different magnitude on one plot (money against receipt count, say) invent a
 * correlation out of where the two axes happen to be pinned. Two of these
 * stacked, or both indexed to a common base, is the honest form.
 */
export function TrendArea({
  data,
  format,
  measure,
  slot = SINGLE_SERIES,
  height = 200,
  className,
}: TrendAreaProps) {
  // `useId` rather than a slug of the measure: two charts on one page whose
  // measures slug to the same string would share one gradient, and the second
  // to mount would silently repaint the first.
  const gradientId = useId();
  const show = (value: number) => formatValue(value, format);
  const hostRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  // `useLayoutEffect` for the first measurement so the chart is never painted at
  // a guessed width and then jumped to the real one.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setWidth(host.clientWidth);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width);
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const colour = vizColor(slot);
  const pad = { top: 14, right: 14, bottom: 22, left: 46 };
  const plotW = Math.max(0, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;

  const max = niceCeiling(Math.max(0, ...data.map((d) => d.value)));
  const stepX = data.length > 1 ? plotW / (data.length - 1) : 0;

  const xOf = (index: number) => pad.left + index * stepX;
  const yOf = (value: number) => pad.top + plotH - (max === 0 ? 0 : (value / max) * plotH);

  const onMove = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (data.length < 2 || plotW <= 0) return;
      const box = event.currentTarget.getBoundingClientRect();
      const x = event.clientX - box.left - pad.left;
      const index = Math.round(x / stepX);
      setActive(Math.min(data.length - 1, Math.max(0, index)));
    },
    [data.length, plotW, stepX, pad.left],
  );

  const onKey = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      setActive((current) => {
        const from = current ?? data.length - 1;
        const next = event.key === 'ArrowRight' ? from + 1 : from - 1;
        return Math.min(data.length - 1, Math.max(0, next));
      });
    },
    [data.length],
  );

  if (data.length === 0) return null;

  const linePath = data.map((d, i) => `${i === 0 ? 'M' : 'L'}${xOf(i)} ${yOf(d.value)}`).join(' ');
  const areaPath =
    data.length > 1
      ? `${linePath} L${xOf(data.length - 1)} ${pad.top + plotH} L${xOf(0)} ${pad.top + plotH} Z`
      : '';

  const last = data.length - 1;
  const shown = active ?? last;
  // Every second label on a crowded axis, so twelve months do not overprint.
  const labelEvery = data.length > 8 ? Math.ceil(data.length / 6) : 1;

  return (
    <div className={cn('space-y-2', className)}>
      <div
        ref={hostRef}
        className="relative"
        style={{ height }}
        onMouseMove={onMove}
        onMouseLeave={() => setActive(null)}
        onKeyDown={onKey}
        onFocus={() => setActive(last)}
        onBlur={() => setActive(null)}
        tabIndex={0}
        role="img"
        aria-label={`${measure} over ${data.length} periods, from ${data[0].label} to ${data[last].label}. Latest ${show(data[last].value)}. Use the arrow keys to read each point.`}
      >
        {width > 0 && (
          <svg width={width} height={height} className="block overflow-visible">
            <defs>
              <linearGradient id={`trend-wash-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={colour} stopOpacity={0.28} />
                <stop offset="100%" stopColor={colour} stopOpacity={0.01} />
              </linearGradient>
            </defs>

            {/* Gridlines: solid hairlines one step off the well, never dashed. */}
            {[0, 0.5, 1].map((fraction) => {
              const y = pad.top + plotH - fraction * plotH;
              return (
                <g key={fraction}>
                  <line
                    x1={pad.left}
                    y1={y}
                    x2={pad.left + plotW}
                    y2={y}
                    stroke={fraction === 0 ? CHROME.axis : CHROME.grid}
                    strokeWidth={1}
                  />
                  <text
                    x={pad.left - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-muted-foreground text-[0.6875rem] tabular-nums"
                  >
                    {compact(max * fraction)}
                  </text>
                </g>
              );
            })}

            {areaPath && <path d={areaPath} fill={`url(#trend-wash-${gradientId})`} />}
            <path
              d={linePath}
              fill="none"
              stroke={colour}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* The crosshair, drawn only while a point is being read. */}
            {active !== null && data.length > 1 && (
              <line
                x1={xOf(active)}
                y1={pad.top}
                x2={xOf(active)}
                y2={pad.top + plotH}
                stroke={CHROME.axis}
                strokeWidth={1}
              />
            )}

            {/* An 8px marker with a 2px ring in the well colour, so it stays
                readable where it sits on top of its own line. */}
            <circle
              cx={xOf(shown)}
              cy={yOf(data[shown].value)}
              r={4}
              fill={colour}
              stroke={CHROME.well}
              strokeWidth={2}
            />

            {/* Axis labels. Thinned on a crowded axis rather than rotated —
                a rotated month is harder to read than a missing one. */}
            {data.map((point, index) =>
              index % labelEvery === 0 || index === last ? (
                <text
                  key={point.label + index}
                  x={xOf(index)}
                  y={height - 6}
                  textAnchor={index === 0 ? 'start' : index === last ? 'end' : 'middle'}
                  className="fill-muted-foreground text-[0.6875rem]"
                >
                  {point.label}
                </text>
              ) : null,
            )}
          </svg>
        )}

        {/* The readout. HTML rather than SVG text so it can carry the panel's own
            type and wrap, and positioned as a percentage so it tracks the point
            without a second measurement pass. */}
        {width > 0 && (
          <div
            className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg"
            style={{
              left: `${((xOf(shown) / width) * 100).toFixed(2)}%`,
              // Flipped inside the plot at both ends, so the tooltip never hangs
              // off the panel on the first or last point.
              transform: `translateX(${shown === 0 ? '0' : shown === last ? '-100%' : '-50%'})`,
            }}
          >
            <span className="font-semibold tabular-nums">{show(data[shown].value)}</span>
            <span className="ml-1.5 text-muted-foreground">{data[shown].label}</span>
          </div>
        )}
      </div>

      {/* The table view. Not a fallback — it is the relief the light palette's
          contrast warning requires, and the thing somebody copying figures into
          a report actually wants. */}
      <details className="group">
        <summary className="w-fit cursor-pointer text-xs text-muted-foreground transition-colors hover:text-primary-strong">
          <span className="group-open:hidden">Show the figures</span>
          <span className="hidden group-open:inline">Hide the figures</span>
        </summary>
        <div className="mt-2 max-h-44 overflow-y-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{measure} by period</caption>
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th scope="col" className="pb-1 font-medium">Period</th>
                <th scope="col" className="pb-1 text-right font-medium">{measure}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {data.map((point, index) => (
                <tr key={point.label + index}>
                  <td className="py-1 text-muted-foreground">{point.label}</td>
                  <td className="py-1 text-right font-medium">{show(point.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/**
 * Rounds an axis top up to something a person would have chosen — 1, 2 or 5
 * times a power of ten. An axis that ends at 8,437 makes the reader do division
 * to place a point; one that ends at 10,000 does not.
 */
function niceCeiling(value: number): number {
  if (value <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalised = value / magnitude;
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return step * magnitude;
}

/** Axis ticks only. Values in the tooltip and the table stay in full. */
function compact(value: number): string {
  if (value === 0) return '0';
  if (Math.abs(value) >= 1e7) return `${(value / 1e7).toFixed(1)}Cr`;
  if (Math.abs(value) >= 1e5) return `${(value / 1e5).toFixed(1)}L`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k`;
  return Math.round(value).toString();
}
