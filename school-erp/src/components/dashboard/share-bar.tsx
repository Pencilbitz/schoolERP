'use client';

import { useState } from 'react';

import { cn } from '@/lib/utils';
import { CATEGORICAL, CHROME, OTHER_SLOT, vizColor, type VizSlot } from './palette';
import { formatValue, type ValueFormat } from './value-format';

export interface ShareSlice {
  name: string;
  value: number;
  /**
   * Overrides the categorical slot. Use it only where the colour already MEANS
   * something to the reader — the ordinal ramp on an ordered scale, a status
   * colour on a state. Never to make a chart match a heading.
   */
  slot?: VizSlot;
}

interface ShareBarProps {
  data: ShareSlice[];
  /**
   * How a value reads. A NAME rather than a function: this is a client
   * component, and a formatter passed in from a server page cannot be
   * serialised — see `value-format.ts`.
   */
  format: ValueFormat;
  /** Named in the readout and the aria-label, e.g. "stock value". */
  measure: string;
  /** Keeps a caller's own order (stages, months) instead of sorting by size. */
  preserveOrder?: boolean;
  className?: string;
}

/**
 * One horizontal stacked bar — part-to-whole.
 *
 * A bar rather than a pie or donut, for two reasons that both come from the
 * data rather than from taste: a class list or a category list routinely has
 * long names, which a pie can only label with leader lines; and adjacent slices
 * of a pie are compared by angle, which people read worse than length. Six
 * segments is the cap, and the seventh onwards folds into "Other" — a generated
 * seventh hue is indistinguishable from one of the six under colour-blindness
 * simulation, so there is no honest way to draw it.
 *
 * The legend carries the VALUE, not just the name. That is the relief the light
 * palette's contrast warning obliges: aqua, yellow and magenta all sit under 3:1
 * on a near-white ground, so no figure here may be reachable only by matching a
 * segment to a swatch. It is also simply the thing people want — nobody reads a
 * 12% slice and then goes hunting for what 12% of the total was.
 */
export function ShareBar({ data, format, measure, preserveOrder = false, className }: ShareBarProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  const show = (value: number) => formatValue(value, format);

  const total = data.reduce((sum, d) => sum + d.value, 0);
  if (total <= 0 || data.length === 0) return null;

  const ordered = preserveOrder ? [...data] : [...data].sort((a, b) => b.value - a.value);
  const head = ordered.slice(0, CATEGORICAL.length);
  const tail = ordered.slice(CATEGORICAL.length);
  const tailValue = tail.reduce((sum, d) => sum + d.value, 0);

  const segments = [
    ...head.map((slice, i) => ({ ...slice, colour: vizColor(slice.slot ?? CATEGORICAL[i]) })),
    ...(tailValue > 0
      ? [{ name: `Other (${tail.length})`, value: tailValue, colour: vizColor(OTHER_SLOT) }]
      : []),
  ];

  const active = hovered !== null ? segments[hovered] : null;
  const pct = (value: number) => (value / total) * 100;

  return (
    <div className={cn('space-y-3', className)}>
      {/* A fixed-height readout, so hovering does not reflow the panel under the
          cursor. `aria-live` makes the same information available to a reader
          who is tabbing the segments rather than pointing at them. */}
      <p className="h-5 truncate text-sm text-muted-foreground" aria-live="polite">
        {active
          ? `${active.name} · ${show(active.value)} · ${pct(active.value).toFixed(pct(active.value) < 10 ? 1 : 0)}%`
          : `${show(total)} total ${measure}`}
      </p>

      {/* Deliberately NOT `role="img"`.

          An element with that role is a leaf: everything inside it is dropped
          from the accessibility tree, which would take these buttons with it and
          leave a screen-reader user a picture they cannot enter. The identity and
          the values are carried instead by each segment's own `aria-label` and by
          the legend below, both of which are reachable by tab. */}
      <div
        className="flex h-6 gap-0.5 overflow-hidden rounded-full"
        style={{ backgroundColor: CHROME.well }}
      >
        {segments.map((segment, index) => (
          <button
            key={segment.name}
            type="button"
            // The 2px gap between segments comes from `gap-0.5` on the track, in
            // the well's own colour — never a border drawn around each fill.
            className={cn(
              'dashboard-bar h-full min-w-0 basis-0 outline-none transition-[filter] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
              hovered === index ? 'brightness-110' : hovered !== null ? 'brightness-90' : '',
            )}
            style={{ flexGrow: segment.value, '--bar-color': segment.colour } as React.CSSProperties}
            onMouseEnter={() => setHovered(index)}
            onMouseLeave={() => setHovered(null)}
            onFocus={() => setHovered(index)}
            onBlur={() => setHovered(null)}
            aria-label={`${segment.name}: ${show(segment.value)}, ${Math.round(pct(segment.value))}%`}
          />
        ))}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1.5">
        {segments.map((segment, index) => (
          <li key={segment.name}>
            <button
              type="button"
              className={cn(
                'flex items-center gap-1.5 rounded-sm text-sm transition-opacity',
                hovered !== null && hovered !== index && 'opacity-45',
              )}
              onMouseEnter={() => setHovered(index)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(index)}
              onBlur={() => setHovered(null)}
            >
              <span
                className="size-2.5 shrink-0 rounded-[2px]"
                style={{ backgroundColor: segment.colour }}
                aria-hidden
              />
              <span className="text-foreground">{segment.name}</span>
              <span className="text-muted-foreground tabular-nums">{show(segment.value)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
