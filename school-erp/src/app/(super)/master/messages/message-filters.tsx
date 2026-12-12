'use client';

import { useState } from 'react';

import { FilterBar, useListQuery, type FilterOption } from '@/components/console/list-filters';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * The date window, shared by both views.
 *
 * Shortcuts for the windows an operator actually asks about — today, the last
 * week, this month, last month (the one being invoiced) — and two date boxes
 * for anything else. The boxes apply together on "Show", not on every
 * keystroke: typing a date one digit at a time would reload the page eight
 * times on the way to the one that was meant.
 */
export function WindowPicker({
  from,
  to,
  today,
}: {
  from: string;
  to: string;
  /** The school's today, from the server — a component must not read the clock. */
  today: string;
}) {
  const { setMany } = useListQuery();
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);

  // Adopt a new window from the URL (a shortcut, the back button) without an
  // effect: adjusted during render, so the boxes never show the old one.
  const [seen, setSeen] = useState(`${from}|${to}`);
  if (seen !== `${from}|${to}`) {
    setSeen(`${from}|${to}`);
    setStart(from);
    setEnd(to);
  }

  const shortcuts = presets(today);

  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="flex rounded-lg border p-0.5" role="group" aria-label="Date range">
        {shortcuts.map((preset) => {
          const active = preset.from === from && preset.to === to;
          return (
            <Button
              key={preset.label}
              size="sm"
              variant="ghost"
              aria-pressed={active}
              onClick={() => setMany({ from: preset.from, to: preset.to })}
              className={cn('h-7 px-2.5 text-xs', active && 'bg-accent text-accent-foreground')}
            >
              {preset.label}
            </Button>
          );
        })}
      </div>

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (start && end) setMany({ from: start, to: end });
        }}
      >
        <label className="grid gap-1 text-xs text-muted-foreground">
          From
          <Input
            type="date"
            value={start}
            max={today}
            onChange={(event) => setStart(event.target.value)}
            className="h-8 w-[9.5rem]"
          />
        </label>
        <label className="grid gap-1 text-xs text-muted-foreground">
          To
          <Input
            type="date"
            value={end}
            max={today}
            onChange={(event) => setEnd(event.target.value)}
            className="h-8 w-[9.5rem]"
          />
        </label>
        <Button type="submit" size="sm" variant="outline" className="h-8">
          Show
        </Button>
      </form>
    </div>
  );
}

function shift(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function presets(today: string): { label: string; from: string; to: string }[] {
  const monthStart = `${today.slice(0, 8)}01`;
  const lastMonthEnd = shift(monthStart, -1);
  const lastMonthStart = `${lastMonthEnd.slice(0, 8)}01`;
  return [
    { label: 'Today', from: today, to: today },
    { label: '7 days', from: shift(today, -6), to: today },
    { label: 'This month', from: monthStart, to: today },
    { label: 'Last month', from: lastMonthStart, to: lastMonthEnd },
  ];
}

/** The log's own filters: which school, which channel, what happened, what for. */
export function LogFilterBar({
  schools,
  purposes,
}: {
  schools: FilterOption[];
  purposes: FilterOption[];
}) {
  return (
    <FilterBar
      searchPlaceholder="Search number, email, text, gateway reference or error…"
      filters={[
        { key: 'school', label: 'School', options: schools, allLabel: 'All schools' },
        {
          key: 'channel',
          label: 'Channel',
          allLabel: 'All channels',
          options: [
            { value: 'sms', label: 'SMS' },
            { value: 'email', label: 'Email' },
            { value: 'whatsapp', label: 'WhatsApp' },
            { value: 'push', label: 'App notification' },
          ],
        },
        {
          key: 'outcome',
          label: 'Result',
          allLabel: 'Every result',
          options: [
            { value: 'sent', label: 'Sent' },
            { value: 'delivered', label: 'Delivered (confirmed)' },
            { value: 'unconfirmed', label: 'Sent, not yet confirmed' },
            { value: 'failed', label: 'Failed' },
            { value: 'skipped', label: 'Not sent (skipped)' },
          ],
        },
        { key: 'purpose', label: 'Type', options: purposes, allLabel: 'Every type' },
      ]}
    />
  );
}
