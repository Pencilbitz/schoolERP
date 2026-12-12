'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';
import { CHROME, DE_EMPHASIS, SINGLE_SERIES, vizColor, type VizSlot } from './palette';
import { formatValue, type ValueFormat } from './value-format';

export interface DualPoint {
  label: string;
  value: number;
}

interface DualTrendProps {
  /** The window being reported on, oldest first. */
  current: DualPoint[];
  /**
   * The equally long run immediately before it, index-aligned to `current`.
   * Empty draws one series and no legend entry for a comparison that does not
   * exist — see `comparePeriods`, which refuses to hand over an unequal run.
   */
  previous?: DualPoint[];
  format: ValueFormat;
  /** What is plotted — the same measure for both series, always. */
  measure: string;
  currentLabel?: string;
  previousLabel?: string;
  slot?: VizSlot;
  height?: number;
  className?: string;
}

/**
 * The same measure over two consecutive equal periods, on one scale.
 *
 * ── Why this exists beside `TrendArea` rather than as a prop on it ──────────
 * `TrendArea` refuses a second series on purpose, and its reasoning is sound:
 * two measures of different magnitude sharing a plot invent a correlation out
 * of wherever the two axes happen to be pinned. That argument is about two
 * MEASURES. This is one measure over two periods — same unit, same scale, one
 * axis — which is the case that note explicitly allows, and it is the only
 * shape that answers "is this better than last time" without making the reader
 * hold twelve numbers in their head.
 *
 * Keeping them apart means `TrendArea`'s refusal stays absolute. A `compare`
 * prop would have been the crack through which somebody eventually plotted
 * receipts against rupees.
 *
 * ── How the two are told apart ──────────────────────────────────────────────
 * The past is a dashed hairline in the de-emphasis grey and the present is a
 * 2px line in the accent, so the pair survives being printed, photocopied and
 * read by somebody who cannot separate the hues — the dash carries the
 * distinction on its own. The grey is `DE_EMPHASIS`, which is reserved for
 * exactly this and can never be mistaken for a categorical series.
 */
export function DualTrend({
  current,
  previous = [],
  format,
  measure,
  currentLabel = 'This period',
  previousLabel = 'Previous period',
  slot = SINGLE_SERIES,
  height = 240,
  className,
}: DualTrendProps) {
  const gradientId = useId();
  const show = (value: number) => formatValue(value, format);
  const hostRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host) setWidth(host.clientWidth);
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  const colour = vizColor(slot);
  const ghost = vizColor(DE_EMPHASIS);
  const pad = { top: 14, right: 14, bottom: 22, left: 48 };
  const plotW = Math.max(0, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;

  const hasGhost = previous.length === current.length && previous.length > 0;

  // ONE ceiling across both series. Scaling each to its own maximum would draw
  // two lines of identical height and report a flat year whatever happened —
  // which is the single way a comparison chart can lie outright.
  const max = niceCeiling(
    Math.max(0, ...current.map((d) => d.value), ...(hasGhost ? previous.map((d) => d.value) : [])),
  );

  const stepX = current.length > 1 ? plotW / (current.length - 1) : 0;
  const xOf = (index: number) => pad.left + index * stepX;
  const yOf = (value: number) => pad.top + plotH - (max === 0 ? 0 : (value / max) * plotH);

  const onMove = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (current.length < 2 || plotW <= 0) return;
      const box = event.currentTarget.getBoundingClientRect();
      const index = Math.round((event.clientX - box.left - pad.left) / stepX);
      setActive(Math.min(current.length - 1, Math.max(0, index)));
    },
    [current.length, plotW, stepX, pad.left],
  );

  const onKey = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      setActive((position) => {
        const from = position ?? current.length - 1;
        const next = event.key === 'ArrowRight' ? from + 1 : from - 1;
        return Math.min(current.length - 1, Math.max(0, next));
      });
    },
    [current.length],
  );

  if (current.length === 0) return null;

  const pathOf = (rows: DualPoint[]) =>
    rows.map((d, i) => `${i === 0 ? 'M' : 'L'}${xOf(i)} ${yOf(d.value)}`).join(' ');

  const linePath = pathOf(current);
  const areaPath =
    current.length > 1
      ? `${linePath} L${xOf(current.length - 1)} ${pad.top + plotH} L${xOf(0)} ${pad.top + plotH} Z`
      : '';

  const last = current.length - 1;
  const shown = active ?? last;
  const labelEvery = current.length > 8 ? Math.ceil(current.length / 6) : 1;

  // The point-by-point delta, which is the number the reader came for. Null
  // where the past was zero: "up from nothing" is not a percentage.
  const delta =
    hasGhost && previous[shown].value > 0
      ? ((current[shown].value - previous[shown].value) / previous[shown].value) * 100
      : null;

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <Key colour={colour} label={currentLabel} />
        {hasGhost && <Key colour={ghost} label={previousLabel} dashed />}
      </div>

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
        aria-label={
          `${measure}, ${currentLabel.toLowerCase()} from ${current[0].label} to ${current[last].label}` +
          `, latest ${show(current[last].value)}` +
          (hasGhost ? `, against ${previousLabel.toLowerCase()}` : '') +
          '. Use the arrow keys to read each period.'
        }
      >
        {width > 0 && (
          <svg width={width} height={height} className="block overflow-visible">
            <defs>
              <linearGradient id={`dual-wash-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={colour} stopOpacity={0.28} />
                <stop offset="100%" stopColor={colour} stopOpacity={0.01} />
              </linearGradient>
            </defs>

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

            {/* The past goes down first, so the present is never occluded by it. */}
            {hasGhost && (
              <path
                d={pathOf(previous)}
                fill="none"
                stroke={ghost}
                strokeWidth={1.5}
                strokeDasharray="4 3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {areaPath && <path d={areaPath} fill={`url(#dual-wash-${gradientId})`} />}
            <path
              d={linePath}
              fill="none"
              stroke={colour}
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {active !== null && current.length > 1 && (
              <line
                x1={xOf(active)}
                y1={pad.top}
                x2={xOf(active)}
                y2={pad.top + plotH}
                stroke={CHROME.axis}
                strokeWidth={1}
              />
            )}

            {hasGhost && (
              <circle
                cx={xOf(shown)}
                cy={yOf(previous[shown].value)}
                r={3}
                fill={ghost}
                stroke={CHROME.well}
                strokeWidth={2}
              />
            )}
            <circle
              cx={xOf(shown)}
              cy={yOf(current[shown].value)}
              r={4}
              fill={colour}
              stroke={CHROME.well}
              strokeWidth={2}
            />

            {current.map((point, index) =>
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

        {width > 0 && (
          <div
            className="pointer-events-none absolute top-0 -translate-x-1/2 rounded-lg border border-border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap shadow-lg"
            style={{
              left: `${((xOf(shown) / width) * 100).toFixed(2)}%`,
              transform: `translateX(${shown === 0 ? '0' : shown === last ? '-100%' : '-50%'})`,
            }}
          >
            <p className="font-medium text-muted-foreground">{current[shown].label}</p>
            <p className="font-semibold tabular-nums">{show(current[shown].value)}</p>
            {hasGhost && (
              <p className="text-muted-foreground tabular-nums">
                {show(previous[shown].value)} before
                {delta !== null && (
                  <span className="ml-1">
                    ({delta >= 0 ? '+' : '−'}
                    {Math.abs(delta).toFixed(0)}%)
                  </span>
                )}
              </p>
            )}
          </div>
        )}
      </div>

      {/* The relief the light palette's contrast warning obliges: no value on
          this chart is reachable only by telling two lines apart. */}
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
                <th scope="col" className="pb-1 text-right font-medium">{currentLabel}</th>
                {hasGhost && (
                  <th scope="col" className="pb-1 text-right font-medium">{previousLabel}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {current.map((point, index) => (
                <tr key={point.label + index}>
                  <td className="py-1 text-muted-foreground">{point.label}</td>
                  <td className="py-1 text-right font-medium tabular-nums">{show(point.value)}</td>
                  {hasGhost && (
                    <td className="py-1 text-right text-muted-foreground tabular-nums">
                      {show(previous[index].value)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** A legend entry that states its own dash pattern, not just its colour. */
function Key({ colour, label, dashed }: { colour: string; label: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <svg width={18} height={8} aria-hidden className="shrink-0">
        <line
          x1={0}
          y1={4}
          x2={18}
          y2={4}
          stroke={colour}
          strokeWidth={dashed ? 1.5 : 2}
          strokeDasharray={dashed ? '4 3' : undefined}
          strokeLinecap="round"
        />
      </svg>
      {label}
    </span>
  );
}

function niceCeiling(value: number): number {
  if (value <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalised = value / magnitude;
  const step = normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 5 ? 5 : 10;
  return step * magnitude;
}

function compact(value: number): string {
  if (value === 0) return '0';
  if (Math.abs(value) >= 1e7) return `${(value / 1e7).toFixed(1)}Cr`;
  if (Math.abs(value) >= 1e5) return `${(value / 1e5).toFixed(1)}L`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(value % 1000 === 0 ? 0 : 1)}k`;
  return Math.round(value).toString();
}
