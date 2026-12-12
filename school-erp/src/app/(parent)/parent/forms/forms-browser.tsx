'use client';

import Link from 'next/link';
import { useState } from 'react';

import {
  CalendarClock,
  CircleCheck,
  ClipboardList,
  Lock,
  Search,
  X,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** Where a form stands for this family. Worked out on the server, read here. */
export type FamilyFormState = 'open' | 'pending' | 'submitted' | 'missed';

export interface FamilyFormItem {
  id: string;
  title: string;
  description: string | null;
  state: FamilyFormState;
  /** The one line under the title, already in words. */
  statusLine: string;
}

const STATE_STYLE: Record<
  FamilyFormState,
  {
    badge: string;
    variant: 'success' | 'warning' | 'info' | 'secondary';
    tile: string;
    icon: typeof ClipboardList;
  }
> = {
  open: {
    badge: 'Needs your answer',
    variant: 'warning',
    tile: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    icon: ClipboardList,
  },
  pending: {
    badge: 'Opens later',
    variant: 'info',
    tile: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
    icon: CalendarClock,
  },
  submitted: {
    badge: 'Answered',
    variant: 'success',
    tile: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    icon: CircleCheck,
  },
  missed: {
    badge: 'No longer open',
    variant: 'secondary',
    tile: 'bg-muted text-muted-foreground',
    icon: Lock,
  },
};

type Lens = 'all' | 'open' | 'submitted' | 'closed';

const LENSES: readonly (readonly [Lens, string])[] = [
  ['all', 'All'],
  ['open', 'To answer'],
  ['submitted', 'Answered'],
  ['closed', 'Closed'],
];

/* "Opens later" sits under To answer: it is still a thing the family will owe. */
const inLens = (item: FamilyFormItem, lens: Lens) =>
  lens === 'all' ||
  (lens === 'open' && (item.state === 'open' || item.state === 'pending')) ||
  (lens === 'submitted' && item.state === 'submitted') ||
  (lens === 'closed' && item.state === 'missed');

/**
 * The family's forms, with a search box and the help desk's tabs.
 *
 * Filtered in the browser: a family holds a handful of forms, all already on
 * the page. The search box only appears once there are enough to need it.
 */
export function FamilyFormsBrowser({ items }: { items: FamilyFormItem[] }) {
  const [lens, setLens] = useState<Lens>('all');
  const [query, setQuery] = useState('');

  const needle = query.trim().toLowerCase();
  const searched = items.filter(
    (item) =>
      !needle ||
      item.title.toLowerCase().includes(needle) ||
      (item.description ?? '').toLowerCase().includes(needle),
  );
  const shown = searched.filter((item) => inLens(item, lens));

  return (
    <div className="space-y-3">
      {items.length > 3 && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            aria-label="Search forms"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search forms"
            className="h-11 rounded-2xl bg-card pr-10 pl-10"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-4 gap-1 rounded-2xl bg-muted/60 p-1 sm:max-w-lg" role="tablist">
        {LENSES.map(([key, label]) => {
          const active = lens === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setLens(key)}
              className={cn(
                'rounded-xl px-1.5 py-1.5 text-center transition-colors',
                active
                  ? 'border border-border bg-card text-primary-strong shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span className="block truncate text-xs font-semibold">{label}</span>
              <span className="block text-[11px] tabular-nums">
                {searched.filter((item) => inLens(item, key)).length}
              </span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">
            {lens === 'open' && !needle ? 'Nothing is waiting on you' : 'Nothing matches'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {lens === 'open' && !needle
              ? 'Every open form has your answer in it.'
              : 'Try another word or another tab.'}
          </p>
        </div>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {shown.map((item) => {
            const style = STATE_STYLE[item.state];
            const Tile = style.icon;
            return (
              <li key={item.id} className="min-w-0">
                <Link
                  href={`/parent/forms/${item.id}`}
                  className="flex h-full gap-3 rounded-none border bg-card p-4 transition-colors hover:bg-accent/35 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span
                    className={cn('flex size-11 shrink-0 items-center justify-center rounded-2xl', style.tile)}
                    aria-hidden
                  >
                    <Tile className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'min-w-0 [overflow-wrap:anywhere]',
                          item.state === 'missed' ? 'font-medium text-muted-foreground' : 'font-semibold',
                        )}
                      >
                        {item.title}
                      </span>
                      <Badge variant={style.variant}>{style.badge}</Badge>
                    </span>
                    {item.description && (
                      <span className="mt-1 line-clamp-2 block text-sm text-muted-foreground">
                        {item.description}
                      </span>
                    )}
                    <span className="mt-1 block text-xs text-muted-foreground">{item.statusLine}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
