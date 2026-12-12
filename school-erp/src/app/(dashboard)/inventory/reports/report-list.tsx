'use client';

import { useMemo, useState } from 'react';
import { Search } from '@/components/icon-set';

import {
  ReportIndexCard,
  REPORT_TONE_CLASSES,
  reportGroupAnchor,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * The inventory report index.
 *
 * ── What went ─────────────────────────────────────────────────────────────
 * Its own card: a `CardTitle` with an `Info` glyph beside it, a two-line
 * clamped description, the words "Generated via Supabase" along the bottom, and
 * a "View Report" button — which made every card a two-target hit area where
 * only one of the targets was the obvious one. No picture of the output, and a
 * footer line that named the database rather than the report's source.
 *
 * It is now the same card every other module's reports use, drawn by
 * `ReportIndexCard`. The search box stays: sixteen reports across five shelves
 * is enough that "where is the HSN one" is a real question, and this is the
 * only report index in the product that answers it by typing.
 *
 * ── Why this one is still a client component ───────────────────────────────
 * Only for that search box. `ReportIndexCard` has no state of its own, so
 * rendering it from here costs a card's worth of markup in the client bundle
 * and nothing else.
 */
export function ReportList({
  groups,
  summaryCards,
}: {
  groups: ReportIndexGroup[];
  summaryCards: React.ReactNode;
}) {
  const [search, setSearch] = useState('');

  const shelves = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return groups
      .map((group) => ({
        ...group,
        reports: needle
          ? group.reports.filter(
              (report) =>
                report.title.toLowerCase().includes(needle) ||
                report.description.toLowerCase().includes(needle),
            )
          : group.reports,
      }))
      .filter((group) => group.reports.length > 0);
  }, [groups, search]);

  return (
    <div className="mt-6 space-y-8">
      <div className="relative max-w-md">
        <Search
          className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          placeholder="Search reports…"
          className="pl-9"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {summaryCards}

      {shelves.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">
          No reports match &ldquo;{search}&rdquo;.
        </p>
      ) : (
        shelves.map((group) => {
          const Icon = group.icon;
          const tone = REPORT_TONE_CLASSES[group.tone];

          return (
            <section
              key={group.key}
              id={reportGroupAnchor(group.key)}
              className="scroll-mt-6 space-y-4"
            >
              <div className="flex items-center gap-3">
                <span
                  className={cn('flex size-9 items-center justify-center rounded-lg', tone.chip)}
                >
                  {Icon && <Icon className="size-4.5" aria-hidden />}
                </span>
                <div className="min-w-0">
                  <h2 className="leading-tight font-semibold">{group.title}</h2>
                  <p className="text-sm text-muted-foreground">{group.blurb}</p>
                </div>
                <span className={cn('ml-4 hidden h-px flex-1 sm:block', tone.rail)} aria-hidden />
              </div>

              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {group.reports.map((report) => (
                  <ReportIndexCard key={report.id} report={report} tone={group.tone} />
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}
