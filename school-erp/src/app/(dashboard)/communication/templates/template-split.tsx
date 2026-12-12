'use client';

import { Search } from '@/components/icon-set';
import { useMemo, useState, type ReactNode } from 'react';

import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * A list on the left and the chosen template on the right.
 *
 * Every tab of Message templates uses it, so the three read alike. Below `lg`
 * the two stack: list first, then the one picked.
 */
export function TemplateSplit<T extends { id: string }>({
  items,
  searchText,
  renderItem,
  renderDetail,
  empty,
  toolbar,
}: {
  items: T[];
  /** The text a search matches against. */
  searchText: (item: T) => string;
  renderItem: (item: T, selected: boolean) => ReactNode;
  renderDetail: (item: T) => ReactNode;
  /** Shown in place of the split when there is nothing at all. */
  empty: ReactNode;
  /** Beside the search box, e.g. an Add button. */
  toolbar?: ReactNode;
}) {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((item) => searchText(item).toLowerCase().includes(q)) : items;
  }, [items, query, searchText]);

  // Keep the pick while it is still in the list; otherwise fall to the first.
  const selected = shown.find((item) => item.id === selectedId) ?? shown[0] ?? null;

  if (items.length === 0) {
    return (
      <div className="space-y-3">
        {toolbar && <div className="flex justify-end">{toolbar}</div>}
        <div className="rounded-none border border-dashed border-border bg-card px-4 py-10 text-center">
          {empty}
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <aside className="flex min-h-0 flex-col overflow-hidden rounded-none border border-border/80 bg-card shadow-xs lg:max-h-[70dvh]">
        <div className="flex items-center gap-2 border-b border-border/60 p-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search templates…"
              aria-label="Search templates"
              className="h-8 pl-8 text-sm"
            />
          </div>
          {toolbar}
        </div>
        {shown.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            No templates match “{query}”.
          </p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y divide-border/60 overflow-y-auto" role="listbox" aria-label="Templates">
            {shown.map((item) => {
              const isSelected = selected?.id === item.id;
              return (
                <li key={item.id} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={cn(
                      'block w-full border-l-2 px-3.5 py-2.5 text-left transition-colors',
                      isSelected
                        ? 'border-l-primary bg-primary/5'
                        : 'border-l-transparent hover:bg-muted/60',
                    )}
                  >
                    {renderItem(item, isSelected)}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      <section className="min-w-0 rounded-none border border-border/80 bg-card shadow-xs">
        {selected ? (
          renderDetail(selected)
        ) : (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            Pick a template on the left to see it here.
          </p>
        )}
      </section>
    </div>
  );
}

/** The heading row of a detail pane: title, badges, and actions on the right. */
export function DetailHeader({
  title,
  subtitle,
  badges,
  actions,
}: {
  title: string;
  subtitle?: string | null;
  badges?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start gap-3 border-b border-border/60 px-5 py-4">
      <div className="min-w-0 flex-1">
        <h3 className="text-base font-semibold break-words">{title}</h3>
        {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
        {badges && <div className="mt-2 flex flex-wrap items-center gap-1.5">{badges}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** The message as it will read, in a quiet box. */
export function MessageBody({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-border/60 bg-muted/40 px-4 py-3 text-sm leading-relaxed whitespace-pre-line break-words">
      {children}
    </div>
  );
}

/** Label / value pairs under the message. */
export function DetailFacts({ facts }: { facts: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {facts.map((fact) => (
        <div key={fact.label} className="min-w-0">
          <dt className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            {fact.label}
          </dt>
          <dd className="mt-0.5 text-sm break-words">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}
