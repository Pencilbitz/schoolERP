'use client';

import { useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { ChevronRight, Search, X } from '@/components/icon-set';

import { MENU_TONES, MenuGrid, type MenuItem } from '@/components/shared/menu-grid';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { cn } from '@/lib/utils';

export interface SettingsHubGroup {
  slug: string;
  title: string;
  description: string;
  icon: MenuItem['icon'];
  tone?: MenuItem['tone'];
  entries: MenuItem[];
}

export function SettingsHub({ groups }: { groups: SettingsHubGroup[] }) {
  const [query, setQuery] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const searching = terms.length > 0;
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => {
        const text = `${group.title} ${entry.title} ${entry.description} ${entry.href.replace(/[-/]/g, ' ')}`.toLowerCase();
        return terms.every((term) => text.includes(term));
      }),
    }))
    .filter((group) => group.entries.length > 0);
  const matchCount = visibleGroups.reduce((count, group) => count + group.entries.length, 0);

  return (
    <>
      <PageHeader
        title="Settings"
        breadcrumbs={[{ label: 'Settings' }]}
        actions={groups.length > 0 && (
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input
              ref={searchInput}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search settings"
              aria-label="Search settings"
              className="h-11 w-full rounded-lg border border-input bg-background pl-9 pr-11 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 [&::-webkit-search-cancel-button]:appearance-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInput.current?.focus();
                }}
                aria-label="Clear search"
                className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
        )}
      />

      {searching && (
        <p role="status" className="text-sm text-muted-foreground">
          {matchCount} {matchCount === 1 ? 'setting' : 'settings'} found
        </p>
      )}

      {groups.length === 0 ? (
        <EmptyState title="No settings available" description="Ask an administrator if you need access to school settings." />
      ) : visibleGroups.length === 0 ? (
        <EmptyState title="No matching settings" description="Try a different word or clear the search." />
      ) : (
        <div className={cn('aurora', !searching && 'grid items-start gap-4 lg:grid-cols-[11rem_minmax(0,1fr)] xl:grid-cols-[13rem_minmax(0,1fr)]')}>
          {!searching && (
            <>
              <details className="rounded-none border border-card-border bg-card p-2 lg:hidden">
                <summary className="min-h-10 cursor-pointer rounded-md px-2.5 py-2 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                  Browse sections
                </summary>
                <SectionLinks groups={groups} className="grid grid-cols-1 gap-1 min-[380px]:grid-cols-2" />
              </details>
              <SectionLinks
                groups={groups}
                className="hidden rounded-none border border-card-border bg-card p-2 lg:sticky lg:top-20 lg:grid lg:max-h-[calc(100dvh-6rem)] lg:gap-1 lg:overflow-y-auto"
              />
            </>
          )}

          <div className="min-w-0 space-y-6">
            {visibleGroups.map((group) => (
              <section
                key={group.slug}
                id={`section-${group.slug}`}
                aria-labelledby={`heading-${group.slug}`}
                className="scroll-mt-20 space-y-2"
              >
                <Link
                  href={`/settings/${group.slug}`}
                  style={{ '--tile-tone': MENU_TONES[group.tone ?? 'neutral'].tint } as CSSProperties}
                  className="group/heading glass glass-tile glass-tile-interactive flex items-center gap-3 rounded-none px-4 py-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg', MENU_TONES[group.tone ?? 'neutral'].chip)}>
                    <group.icon className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 id={`heading-${group.slug}`} className="font-semibold tracking-tight">{group.title}</h2>
                    <p className="text-sm text-pretty text-muted-foreground">{group.description}</p>
                  </div>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground motion-safe:transition-transform motion-safe:group-hover/heading:translate-x-0.5" aria-hidden />
                </Link>
                <MenuGrid items={group.entries} variant="glass" />
              </section>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function SectionLinks({ groups, className }: { groups: SettingsHubGroup[]; className: string }) {
  return (
    <nav aria-label="Settings sections" className={className}>
      {groups.map((group) => (
        <a
          key={group.slug}
          href={`#section-${group.slug}`}
          className="flex min-h-11 items-center gap-2 rounded-md px-2.5 py-1.5 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none lg:min-h-8"
        >
          <span className={cn('grid size-7 shrink-0 place-items-center rounded-md', MENU_TONES[group.tone ?? 'neutral'].chip)}>
            <group.icon className="size-4" aria-hidden />
          </span>
          {group.title}
        </a>
      ))}
    </nav>
  );
}
