'use client';

import { useState } from 'react';

import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface CategoryShare {
  name: string;
  value: number;
}

/**
 * Categorical slots validated against this app's card surfaces (light
 * #ffffff, dark #121927) — see the dataviz skill's validator. The app's own
 * `--chart-1..6` tokens fail the CVD and normal-vision floors outright, so
 * this chart carries its own local palette rather than propagate that.
 */
const SLOTS = [
  { light: '#2a78d6', dark: '#3987e5', ink: 'light' as const }, // blue
  { light: '#eb6834', dark: '#d95926', ink: 'light' as const }, // orange
  { light: '#1baf7a', dark: '#199e70', ink: 'dark' as const }, // aqua
  { light: '#eda100', dark: '#c98500', ink: 'dark' as const }, // yellow
  { light: '#e87ba4', dark: '#d55181', ink: 'dark' as const }, // magenta
  { light: '#008300', dark: '#008300', ink: 'light' as const }, // green
];
const OTHER_SLOT = { light: '#8a8a86', dark: '#8a8a86' };

/**
 * A single horizontal stacked bar for part-to-whole share — the form the
 * dataviz skill recommends over a pie/donut for this many categories. Colour
 * carries identity (categorical), a legend and hover readout keep every value
 * reachable without relying on the bar geometry alone.
 */
export function StockByCategoryChart({ data }: { data: CategoryShare[] }) {
  const [hovered, setHovered] = useState<number | null>(null);

  const total = data.reduce((sum, d) => sum + d.value, 0);
  if (total <= 0 || data.length === 0) return null;

  const sorted = [...data].sort((a, b) => b.value - a.value);
  const top = sorted.slice(0, SLOTS.length);
  const rest = sorted.slice(SLOTS.length);
  const otherValue = rest.reduce((sum, d) => sum + d.value, 0);

  const segments = [
    ...top.map((d, i) => ({ ...d, light: SLOTS[i].light, dark: SLOTS[i].dark })),
    ...(otherValue > 0 ? [{ name: 'Other', value: otherValue, light: OTHER_SLOT.light, dark: OTHER_SLOT.dark }] : []),
  ];

  const active = hovered !== null ? segments[hovered] : null;

  return (
    <div className="space-y-3">
      <p className="h-5 text-sm text-muted-foreground" aria-live="polite">
        {active
          ? `${active.name}: ${formatCurrency(active.value)} (${Math.round((active.value / total) * 100)}%)`
          : 'Hover or focus a segment for its value.'}
      </p>

      <div className="flex h-6 gap-0.5 overflow-hidden rounded-full bg-card" role="group" aria-label="Stock value by category">
        {segments.map((segment, index) => {
          const pct = (segment.value / total) * 100;
          return (
            <button
              key={segment.name}
              type="button"
              className={cn(
                'dashboard-bar h-full min-w-0 basis-0 outline-none transition-[filter] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                hovered === index ? 'brightness-110' : hovered !== null ? 'brightness-90' : '',
              )}
              style={{
                flexGrow: segment.value,
                '--bar-color': `light-dark(${segment.light}, ${segment.dark})`,
              } as React.CSSProperties}
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
              aria-label={`${segment.name}: ${formatCurrency(segment.value)}, ${Math.round(pct)}%`}
            />
          );
        })}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {segments.map((segment, index) => (
          <li key={segment.name}>
            <button
              type="button"
              className={cn(
                'flex items-center gap-1.5 rounded-sm text-sm transition-opacity',
                hovered !== null && hovered !== index && 'opacity-50',
              )}
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
            >
              <span
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{ backgroundColor: `light-dark(${segment.light}, ${segment.dark})` }}
                aria-hidden
              />
              <span className="text-foreground">{segment.name}</span>
              <span className="tabular-nums text-muted-foreground">
                {Math.round((segment.value / total) * 100)}%
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
