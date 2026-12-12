'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { CalendarRange, GraduationCap, Layers, Scale, Search, Trophy } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Crown, GRADING_TONES, PanelHead } from '@/features/exams/grading-ui';
import type { ScopeRow } from '@/features/exams/rule-index';
import { cn } from '@/lib/utils';

type Tab = 'classes' | 'exams' | 'terms';
type Shown = 'all' | 'own' | 'inherited';

/**
 * Every class, assessment and term in the session, and what each one does.
 *
 * ── Why this replaced the list of overrides ───────────────────────────────
 * The old panel listed only the scopes that differed, which answers "what is
 * unusual" and not "where do I change Grade 9" — and the second is the
 * question somebody arrives with. A class following the school rule appeared
 * nowhere at all, so the only way to reach its page was to know the picker
 * existed. Now every scope has a row, the row says what it grades and passes
 * by today, and chips mark the rules it states itself.
 *
 * ── Why chips and not bold type ───────────────────────────────────────────
 * The first version of this table marked an override by setting the cell in
 * bold, with a footnote explaining it. Three weights of the same grey is not a
 * distinction anybody sees on a screen full of numbers, and a reader who has
 * not read the footnote cannot see it at all. A named chip per rule says which
 * of the three is stated here — which is also the thing the footnote could not
 * say, because a class may state its pass mark and inherit its scale.
 */
export function RuleOverview({
  classes,
  exams,
  terms,
}: {
  classes: ScopeRow[];
  exams: ScopeRow[];
  terms: ScopeRow[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('classes');
  const [shown, setShown] = useState<Shown>('all');
  const [query, setQuery] = useState('');

  const rows = tab === 'classes' ? classes : tab === 'exams' ? exams : terms;

  const stated = (row: ScopeRow) => row.ownScale || row.ownPass || row.ownRank;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (needle && !row.name.toLowerCase().includes(needle)) return false;
      if (shown === 'own') return stated(row);
      if (shown === 'inherited') return !stated(row);
      return true;
    });
  }, [rows, query, shown]);

  const href = (row: ScopeRow) =>
    tab === 'classes'
      ? `/settings/exams/class/${row.id}`
      : tab === 'exams'
        ? `/settings/exams/assessment/${row.id}`
        : `/settings/exams/term/${row.id}`;

  const TABS: { key: Tab; label: string; icon: typeof GraduationCap; rows: ScopeRow[] }[] = [
    { key: 'classes', label: 'Classes', icon: GraduationCap, rows: classes },
    { key: 'exams', label: 'Assessments', icon: Layers, rows: exams },
    { key: 'terms', label: 'Terms', icon: CalendarRange, rows: terms },
  ];

  const overrides = rows.filter(stated).length;

  const FILTERS: { key: Shown; label: string; count: number }[] = [
    { key: 'all', label: 'Everything', count: rows.length },
    { key: 'own', label: 'States its own', count: overrides },
    { key: 'inherited', label: 'Follows the rule above', count: rows.length - overrides },
  ];

  return (
    <section className="panel">
      <Crown tone="amber" />
      <PanelHead
        tone="amber"
        icon={Layers}
        title="Where each rule is set"
        hint="Everything in this academic year, and the rules it currently grades, passes and ranks by. Open any row to change only that one."
      />

      {/* The scope rail. `overflow-x-auto` with `shrink-0` items: the panel's
          own `overflow-hidden` clips an overflowing rail rather than scrolling
          it, so on a phone the last tab is simply unreachable. */}
      <div className="flex items-center gap-5 overflow-x-auto border-b border-border px-4 sm:gap-6">
        {TABS.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => {
              setTab(option.key);
              setShown('all');
            }}
            aria-current={option.key === tab ? 'page' : undefined}
            className={cn(
              'relative -mb-px flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
              option.key === tab
                ? 'border-amber-400 text-amber-700 dark:text-amber-300'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            <option.icon className="size-4" aria-hidden />
            {option.label}
            <span className="text-xs tabular-nums opacity-70">{option.rows.length}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface/40 px-4 py-2.5">
        {FILTERS.map((filter) => (
          <button
            key={filter.key}
            type="button"
            onClick={() => setShown(filter.key)}
            aria-pressed={filter.key === shown}
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
              filter.key === shown
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-input bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            {filter.label}
            <span className="tabular-nums opacity-70">{filter.count}</span>
          </button>
        ))}

        <div className="relative ml-auto w-full sm:w-56">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a name…"
            aria-label="Find a class, assessment or term"
            className="h-9 pl-8"
          />
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">
          {rows.length === 0
            ? 'Nothing in this session yet.'
            : query.trim()
              ? `Nothing here matches “${query}”.`
              : shown === 'own'
                ? 'Nothing at this level states a rule of its own — everything follows the school rule.'
                : 'Every one of these states a rule of its own.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[42rem] text-sm">
            <thead className="bg-muted/60 text-left text-xs tracking-wide text-muted-foreground uppercase">
              <tr>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-3 py-2 font-medium">Graded on</th>
                {tab !== 'terms' && <th className="px-3 py-2 font-medium">Passes at</th>}
                {/*
                  No "Rounded" column. It was one, and it printed the same
                  figure down every row — rounding is the grading SCALE's since
                  0574, so "Graded on" already decides it and a second column
                  only invited somebody to look for a per-class control that
                  does not exist.
                */}
                {tab !== 'terms' && <th className="px-3 py-2 font-medium">Rank</th>}
                <th className="px-3 py-2 font-medium">Stated here</th>
                <th className="w-20 px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visible.map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer transition-colors hover:bg-muted/40"
                  onClick={() => router.push(href(row))}
                >
                  <td className="px-4 py-2">
                    <span className="block font-medium">{row.name}</span>
                    {row.note && (
                      <span className="block text-xs text-muted-foreground">{row.note}</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {row.scaleName ?? <span className="text-warning-strong">no scale</span>}
                  </td>
                  {tab !== 'terms' && (
                    <td className="px-3 py-2 tabular-nums">
                      {row.passMark === null ? '—' : `${row.passMark}%`}
                    </td>
                  )}
                  {tab !== 'terms' && (
                    <td
                      className={cn(
                        'px-3 py-2',
                        row.ranks ? 'text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {row.ranks ? 'Yes' : 'No'}
                    </td>
                  )}
                  <td className="px-3 py-2">
                    <OwnChips row={row} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Button
                      asChild
                      size="sm"
                      variant="ghost"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <Link href={href(row)}>Open</Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="border-t border-border bg-surface/50 px-4 py-2.5 text-xs text-muted-foreground">
        A row without a label follows the school rule. A row with a label keeps its own rule, even when the school rule changes. A term can set only the grading scale.
      </p>
    </section>
  );
}

/** Which of the three rules this scope states for itself. */
function OwnChips({ row }: { row: ScopeRow }) {
  const chips = [
    row.ownScale && { key: 'scale', label: 'Scale', icon: GraduationCap, tone: 'violet' as const },
    row.ownPass && { key: 'pass', label: 'Pass', icon: Scale, tone: 'emerald' as const },
    row.ownRank && { key: 'rank', label: 'Rank', icon: Trophy, tone: 'violet' as const },
  ].filter(Boolean) as { key: string; label: string; icon: typeof Scale; tone: 'violet' | 'emerald' | 'sky' }[];

  if (chips.length === 0) {
    return <span className="text-xs text-muted-foreground">Inherited</span>;
  }

  return (
    <span className="flex flex-wrap gap-1">
      {chips.map((chip) => (
        <span
          key={chip.key}
          className={cn(
            'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium',
            GRADING_TONES[chip.tone].chip,
          )}
        >
          <chip.icon className="size-3" aria-hidden />
          {chip.label}
        </span>
      ))}
    </span>
  );
}
