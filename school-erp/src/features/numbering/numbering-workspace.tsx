'use client';

import {
  BookOpen,
  Briefcase,
  GraduationCap,
  Headset,
  IndianRupee,
  Search,
  UserPlus,
  X,
} from '@/components/icon-set';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SERIES_GROUPS, type SeriesGroup } from '@/features/numbering/catalogue';
import type { SeriesState, TargetOption } from '@/features/numbering/queries';
import {
  NumberAnatomy,
  SeriesPanel,
  SeriesRailEntry,
  type DocStyle,
} from '@/features/numbering/series-panel';
import { cn } from '@/lib/utils';

/**
 * Document numbering, for the whole ERP, on one screen.
 *
 * ── Why one screen and not nine ─────────────────────────────────────────────
 * A school does not think of "the admission counter" and "the receipt counter"
 * as separate settings; it thinks about the numbers its office writes in its
 * registers, and it sets them all up on the day it opens. Before this they were
 * spread over four places — two of which were pages about something else, and
 * one of which was not a page at all, because a transfer certificate simply
 * took a number out of the admission run and nobody had ever been asked.
 *
 * ── Why a rail and one panel, rather than nineteen accordions ───────────────
 * The accordions were honest and they did not scale. Nineteen cards at card
 * scale is four screens of scrolling before a school can see what it numbers
 * with, and the one document a visitor came for was edited inside a strip that
 * moved every time another card opened. The rail lists all nineteen in a column
 * you can look down — each with its next number, which is what half the visits
 * are about — and the panel beside it stays put while the work is done. It is
 * the same shape the fee module's own numbering screen uses, and both are drawn
 * by `series-panel.tsx`, so learning one is learning the other.
 *
 * ── What the preview promises ───────────────────────────────────────────────
 * A saved run's badge came from the database: it is literally what the next
 * document will carry. While a field is being typed the badge is computed
 * instead from the mirror in `format.ts`, because a round trip per keystroke is
 * not a preview. Both are the same rule; the SQL is the one that decides.
 */

/**
 * A colour and an icon per module.
 *
 * Nineteen documents in one column is a wall, and the thing a reader needs
 * first is not the words — it is "which part of the school is this". Colour
 * carries that before anything is read, and the search narrows the rest.
 *
 * Taken from the chart ramp rather than the status colours: these are
 * CATEGORIES, not states, and green would say "good" on a page where nothing is
 * good or bad. The tile is the colour at 15% with the icon in full strength, so
 * it stays legible in both themes without needing a foreground pair.
 */
const GROUP_STYLE: Record<SeriesGroup, DocStyle> = {
  Admission: { icon: UserPlus, tile: 'bg-chart-3/15 text-chart-3', bar: 'bg-chart-3' },
  Students: { icon: GraduationCap, tile: 'bg-chart-6/15 text-chart-6', bar: 'bg-chart-6' },
  Fees: { icon: IndianRupee, tile: 'bg-chart-1/15 text-chart-1', bar: 'bg-chart-1' },
  Staff: { icon: Briefcase, tile: 'bg-chart-2/20 text-chart-2', bar: 'bg-chart-2' },
  Library: { icon: BookOpen, tile: 'bg-chart-5/15 text-chart-5', bar: 'bg-chart-5' },
  'Help desk': { icon: Headset, tile: 'bg-chart-4/15 text-chart-4', bar: 'bg-chart-4' },
};

export function NumberingWorkspace({
  series,
  targetOptions,
  sessionToken,
  canEdit,
}: {
  series: SeriesState[];
  targetOptions: TargetOption[];
  /** The academic session `{session}` stands for right now. */
  sessionToken: string;
  canEdit: boolean;
}) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<SeriesGroup | 'all'>('all');
  const [active, setActive] = useState<string>(series[0]?.definition.key ?? '');

  // Counted over the WHOLE list, not the filtered one: a chip showing the
  // number of matches for the search currently typed is a chip whose number
  // changes as you type and tells you nothing about where to look next.
  const counts = useMemo(() => {
    const map: Record<string, number> = { all: series.length };
    for (const entry of series) {
      map[entry.definition.group] = (map[entry.definition.group] ?? 0) + 1;
    }
    return map;
  }, [series]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return series.filter((entry) => {
      if (group !== 'all' && entry.definition.group !== group) return false;
      if (!needle) return true;

      // Searched over everything a school might have in mind when they come
      // looking: what the document is called, what it says, the prefix printed
      // on it, the name of a book somebody set up, the token in the design, and
      // the designs themselves. Looking up "BON" or "transport" should find the
      // row without knowing which of those the word belongs to.
      const haystack = [
        entry.definition.label,
        entry.definition.description,
        entry.definition.group,
        entry.definition.key,
        entry.definition.token ?? '',
        ...entry.runs.flatMap((run) => [run.name ?? '', run.prefix, run.suffix, run.preview]),
        ...entry.designs.map((design) => design.name),
      ]
        .join(' ')
        .toLowerCase();

      return haystack.includes(needle);
    });
  }, [series, query, group]);

  // The panel follows the rail rather than being a second thing to choose: a
  // filter that hides the document being edited, leaving its form open beside
  // an unrelated list, is how somebody saves a prefix onto the wrong register.
  // So it falls back to the first row still standing.
  const current = filtered.find((entry) => entry.definition.key === active) ?? filtered[0] ?? null;

  const chips: { key: SeriesGroup | 'all'; label: string }[] = [
    { key: 'all', label: 'All' },
    ...SERIES_GROUPS.map((name) => ({ key: name, label: name })),
  ];

  return (
    <div className="space-y-3">
      <NumberAnatomy sessionToken={sessionToken} />

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        {/* `top-16` and not `top-0`: the app header is sticky and 3.5rem tall,
            so a rail stuck any higher slides under it. Its own scroll, because
            nineteen documents is taller than a laptop viewport and a stuck
            column with its foot cut off is worse than one that scrolls. */}
        <div className="space-y-2 lg:sticky lg:top-16 lg:max-h-[calc(100vh-5rem)] lg:overflow-y-auto lg:pe-1">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search — “ADM”, “receipt”, “bonafide”"
              aria-label="Search document numbering"
              className="h-8 pr-8 pl-8 text-[0.8125rem]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear the search"
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1">
            {chips.map((chip) => {
              const style = chip.key === 'all' ? null : GROUP_STYLE[chip.key];
              const on = group === chip.key;

              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => setGroup(chip.key)}
                  aria-pressed={on}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[0.7rem] transition-colors',
                    on ? 'border-transparent font-medium' : 'bg-card hover:bg-muted',
                    on && (style ? style.tile : 'bg-foreground text-background'),
                  )}
                >
                  {chip.label}
                  <span className="tabular-nums opacity-70">{counts[chip.key] ?? 0}</span>
                </button>
              );
            })}
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-md border border-dashed p-4 text-center">
              <p className="text-[0.8125rem] font-medium">Nothing found for “{query}”</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Every number this school gives out is on this page. Try the letters printed on the
                paper, like ADM or RCP.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => {
                  setQuery('');
                  setGroup('all');
                }}
              >
                Show all
              </Button>
            </div>
          ) : (
            SERIES_GROUPS.map((name) => {
              const rows = filtered.filter((entry) => entry.definition.group === name);
              if (rows.length === 0) return null;

              return (
                <section key={name} className="space-y-1">
                  <h2 className="px-0.5 pt-1 text-[0.65rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                    {name}
                  </h2>
                  {rows.map((entry) => (
                    <SeriesRailEntry
                      key={entry.definition.key}
                      style={GROUP_STYLE[entry.definition.group]}
                      label={entry.definition.label}
                      detail={countLabel(entry)}
                      preview={entry.runs.find((run) => run.name === null)?.preview ?? ''}
                      active={current?.definition.key === entry.definition.key}
                      onSelect={() => setActive(entry.definition.key)}
                    />
                  ))}
                </section>
              );
            })
          )}
        </div>

        <div className="min-w-0">
          {current && (
            <SeriesPanel
              key={current.definition.key}
              state={current}
              style={GROUP_STYLE[current.definition.group]}
              targetOptions={targetOptions}
              sessionToken={sessionToken}
              canEdit={canEdit}
              note={
                current.definition.key === 'receipt' || current.definition.key === 'challan' ? (
                  <p className="rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground">
                    {current.definition.note}{' '}
                    <Link href="/settings/fee-numbering" className="underline underline-offset-4">
                      Open the fee module&rsquo;s own numbering screen
                    </Link>
                    .
                  </p>
                ) : undefined
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}

/** How many books this document is kept in, said as a phrase rather than a count. */
function countLabel(entry: SeriesState): string {
  const named = entry.runs.filter((run) => run.name !== null).length;
  if (named === 0) return 'One book for the whole school';
  return `${named + 1} books`;
}
