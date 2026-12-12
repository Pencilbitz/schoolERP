'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { ArrowUpRight, Link2, Pin, PinOff, Plus, Search, Star } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { useHoverPrefetch } from '@/components/layout/hover-prefetch';
import { toggleFavouriteLink } from '@/features/dashboard/quick-links-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * The two shortcut lists, and the picker that fills the second one.
 *
 * A client component, unlike the rest of the personal rail, because pinning has
 * to feel instant: the reader opens the picker, taps four rows and closes it,
 * and a server round trip between each tap would make that four visible waits.
 * The rows update locally and the action is fired behind them.
 *
 * Icons do not cross the boundary — this file is `'use client'`, so the link
 * rows draw a generic glyph rather than each destination's own. The alternative
 * is passing a client reference per link from the server, which is a lot of
 * machinery for an 16px mark in a list that is already labelled.
 */

export interface QuickLinkRow {
  href: string;
  label: string;
  section?: string;
}

export function QuickLinksPanel({
  frequent,
  favourites: initialFavourites,
  available,
}: {
  frequent: QuickLinkRow[];
  favourites: QuickLinkRow[];
  available: QuickLinkRow[];
}) {
  const router = useRouter();
  const [favourites, setFavourites] = useState(initialFavourites);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [, startSaving] = useTransition();

  const pinned = useMemo(
    () => new Set(favourites.map((link) => link.href)),
    [favourites],
  );

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return available.slice(0, 60);
    return available
      .filter(
        (link) =>
          link.label.toLowerCase().includes(needle) ||
          link.section?.toLowerCase().includes(needle),
      )
      .slice(0, 60);
  }, [available, query]);

  function toggle(link: QuickLinkRow) {
    setFavourites((current) =>
      current.some((row) => row.href === link.href)
        ? current.filter((row) => row.href !== link.href)
        : [...current, link],
    );
    startSaving(async () => {
      await toggleFavouriteLink(link.href);
      // The server filters favourites by grant on read, so the refresh is what
      // makes a rejected pin disappear again rather than linger optimistically.
      router.refresh();
    });
  }

  return (
    <>
      <div className="space-y-5">
        <Section
          title="Frequently used"
          hint="Built from where you actually go."
          empty="Move around the app and your most-used screens collect here."
          rows={frequent}
        />

        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="eyebrow">Your favourite links</p>
            <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
              <Plus className="size-3.5" aria-hidden />
              Add
            </Button>
          </div>

          {favourites.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Pin the screens you open every day and they will be here.
            </p>
          ) : (
            <ul className="space-y-1">
              {favourites.map((link) => (
                <li key={link.href} className="group/row flex items-center gap-1">
                  <LinkRow link={link} />
                  <button
                    type="button"
                    onClick={() => toggle(link)}
                    aria-label={`Unpin ${link.label}`}
                    className="shrink-0 rounded-md p-1.5 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 hover:bg-accent focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <PinOff className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
          <SheetHeader className="px-5 py-4">
            <SheetTitle>Pin a shortcut</SheetTitle>
            <SheetDescription>
              Every screen your access opens. Pinned links stay on your dashboard.
            </SheetDescription>
          </SheetHeader>

          <div className="border-b border-border/60 px-5 py-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search screens…"
                className="pl-9"
                aria-label="Search screens"
              />
            </div>
          </div>

          <div className="h-[calc(100dvh-13rem)] overflow-y-auto px-5 py-3">
            <ul className="space-y-1">
              {matches.map((link) => {
                const on = pinned.has(link.href);
                return (
                  <li key={link.href}>
                    <button
                      type="button"
                      onClick={() => toggle(link)}
                      aria-pressed={on}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left transition-colors',
                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        on ? 'border-transparent bg-accent/50' : 'border-border/60 hover:bg-accent/30',
                      )}
                    >
                      {on ? (
                        <Star className="size-4 shrink-0 text-warning-strong" aria-hidden />
                      ) : (
                        <Pin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{link.label}</span>
                        {link.section && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {link.section}
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {matches.length === 0 && (
              <p className="py-10 text-center text-sm text-muted-foreground">
                No screen matches “{query}”.
              </p>
            )}
          </div>

          <div className="flex justify-end border-t border-border/60 px-5 py-3">
            <Button size="sm" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function Section({
  title,
  hint,
  empty,
  rows,
}: {
  title: string;
  hint: string;
  empty: string;
  rows: QuickLinkRow[];
}) {
  return (
    <div>
      <div className="mb-2">
        <p className="eyebrow">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((link) => (
            <li key={link.href}>
              <LinkRow link={link} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function LinkRow({ link }: { link: QuickLinkRow }) {
  return (
    <Link
      href={link.href}
      {...useHoverPrefetch(link.href)}
      className={cn(
        'group flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-2 transition-colors',
        'hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
      )}
    >
      <span
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
      >
        <Link2 className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{link.label}</span>
        {link.section && (
          <span className="block truncate text-xs text-muted-foreground">{link.section}</span>
        )}
      </span>
      <ArrowUpRight
        className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
        aria-hidden
      />
    </Link>
  );
}
