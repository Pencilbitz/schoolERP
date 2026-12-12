'use client';

import Link from 'next/link';
import { ChevronRight, type AppIcon } from '@/components/icon-set';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export interface MenuItem {
  href: string;
  title: string;
  description: string;
  icon: AppIcon;
  tone?: 'primary' | 'success' | 'warning' | 'info' | 'destructive' | 'neutral';
  disabled?: boolean;
  detail?: ReactNode;
  /**
   * A word beside the title — "Coming next", "Beta".
   *
   * Exists so a tile that cannot be opened can say WHY without that reason
   * being smuggled into its description. A greyed tile with no explanation
   * reads as a permission problem, and the first thing it costs is somebody
   * asking an administrator for access they already have.
   */
  badge?: string;
}

/**
 * A tone is four decisions, written out in full.
 *
 * Full class strings rather than `bg-${tone}-subtle`: Tailwind scans source
 * text, so a class assembled at runtime is a class that was never generated and
 * the tile comes out unstyled.
 *
 * `chip` fills rather than outlines. The icon used to sit in a card-coloured
 * square with a faint ring, which at 36px is a grey box on a white card — the
 * tone was technically present and invisible in practice. Filling it is what
 * makes a wall of forty tiles scannable by colour instead of by reading every
 * title.
 *
 * `rail` is the strip down the left edge. It carries the same colour at full
 * strength, so the tone survives being glanced at from a distance where a
 * 36px chip has blurred into the text beside it.
 *
 * `tint` is the raw token, not a class: the glass variant mixes its own
 * gradient from it in CSS (see `.glass-tile` in `globals.css`), which is how
 * six tones share one gradient definition instead of six that can drift.
 */
export const MENU_TONES = {
  primary: {
    chip: 'bg-primary-subtle text-primary-subtle-foreground',
    rail: 'bg-primary',
    tint: 'var(--primary)',
    hover: 'group-hover:border-primary/45',
    action: 'text-primary',
  },
  success: {
    chip: 'bg-success-subtle text-success-strong',
    rail: 'bg-success',
    tint: 'var(--success)',
    hover: 'group-hover:border-success/45',
    action: 'text-success-strong',
  },
  warning: {
    chip: 'bg-warning-subtle text-warning-strong',
    rail: 'bg-warning',
    tint: 'var(--warning)',
    hover: 'group-hover:border-warning/50',
    action: 'text-warning-strong',
  },
  info: {
    chip: 'bg-info-subtle text-info-strong',
    rail: 'bg-info',
    tint: 'var(--info)',
    hover: 'group-hover:border-info/45',
    action: 'text-info-strong',
  },
  destructive: {
    chip: 'bg-destructive-subtle text-destructive',
    rail: 'bg-destructive',
    tint: 'var(--destructive)',
    hover: 'group-hover:border-destructive/45',
    action: 'text-destructive',
  },
  neutral: {
    chip: 'bg-muted text-muted-foreground',
    rail: 'bg-muted-foreground/40',
    tint: 'var(--muted-foreground)',
    hover: 'group-hover:border-foreground/25',
    action: 'text-foreground',
  },
} as const;

/**
 * The grid of destination tiles used by every settings hub.
 *
 * ── Why the entrance animation is CSS ──────────────────────────────────────
 * These tiles were `motion.div`s starting at `opacity: 0` and animating to 1 on
 * mount. On the Master Setup hub — 87 tiles in one grid — that animation never
 * ran, and every tile stayed at the initial state: the page rendered as six
 * thousand pixels of blank space with only the group headings visible. The
 * links were all there, focusable and clickable, and none of them could be seen.
 *
 * An animation whose failure mode is "the content is permanently invisible" is
 * the wrong tool for showing content. A CSS keyframe cannot fail that way: it
 * runs off the element existing, needs no JavaScript to have hydrated, and if
 * animations are disabled entirely the tile simply is where it belongs. The
 * stagger rides on a custom property so it stays per-tile without inline
 * keyframes, and it is capped — past the first handful, waiting longer only
 * delays the page.
 *
 * `prefers-reduced-motion` is honoured in `globals.css`, which the framer
 * version never checked.
 *
 * ── Why there are two looks ────────────────────────────────────────────────
 * `plain` is the app's everyday hairline card, and it is what the inventory and
 * bulk-upload menus keep: those sit on a page with tables under them, and a
 * translucent tile floating over a grid of rows is depth that means nothing.
 *
 * `glass` is for the settings hubs, which are the one place in the ERP that is
 * nothing but doorways — no table, no form, no figures to compete with. There
 * the tile is made of the same material as a dashboard panel and carries a
 * diagonal wash of its own tone, so eighty destinations are told apart by
 * colour before a single title is read. The variant is opt-in per screen for
 * exactly that reason: it is a statement about the page, not a coat of paint.
 */
export function MenuGrid({
  items,
  variant = 'plain',
}: {
  items: MenuItem[];
  variant?: 'plain' | 'glass' | 'compact';
}) {
  const glass = variant === 'glass';

  if (variant === 'compact') {
    return (
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => (
          <li key={item.href || item.title} className="min-w-0">
            <CompactMenuItem item={item} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3 xl:grid-cols-4">
      {items.map((item, index) => {
        const Icon = item.icon;
        const tone = MENU_TONES[item.tone ?? 'primary'];

        const card = (
          <div
            style={glass ? ({ '--tile-tone': tone.tint } as React.CSSProperties) : undefined}
            className={cn(
              'group relative flex h-full min-w-0 flex-col gap-2.5 overflow-hidden p-4 pl-5 sm:gap-3',
              glass
                ? 'glass glass-tile rounded-xl'
                : 'surface-card transition-all',
              item.disabled
                ? cn('cursor-not-allowed opacity-55', glass && 'glass-tile-muted')
                : glass
                  ? 'glass-tile-interactive'
                  : cn('hover:-translate-y-0.5 hover:shadow-md', tone.hover),
            )}
          >
            {/* The tone, at a size that survives a glance down the page. On
                glass the strip is faded out down its length by a mask, so it
                reads as part of the same wash rather than as a solid bar ruled
                against a translucent pane. One mask for all six tones — the
                colour is still whatever `rail` painted. */}
            <span
              className={cn(
                'absolute inset-y-0 left-0 w-1',
                tone.rail,
                glass &&
                  '[mask-image:linear-gradient(to_bottom,black_0%,black_35%,transparent_100%)]',
              )}
              aria-hidden
            />

            <div className="flex items-start justify-between gap-2">
              <span
                className={cn(
                  'flex size-9 shrink-0 items-center justify-center rounded-lg',
                  tone.chip,
                )}
              >
                <Icon className="size-[1.125rem]" aria-hidden />
              </span>
              {item.badge && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[0.65rem] font-medium text-muted-foreground',
                    glass ? 'bg-background/55 backdrop-blur-sm' : 'bg-muted',
                  )}
                >
                  {item.badge}
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <p className="break-words text-base leading-snug font-semibold">{item.title}</p>
              <p className="break-words text-sm leading-snug text-pretty text-muted-foreground">{item.description}</p>
              {item.detail}
            </div>

            {/* Named once, on the tile the pointer is actually over, rather than
                printed forty times down the page. */}
            <span
              className={cn(
                'flex items-center gap-1 text-xs font-medium transition-opacity',
                tone.action,
                item.disabled ? 'invisible' : 'opacity-0 group-hover:opacity-100',
              )}
            >
              Open
              <ChevronRight
                className="size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </span>
          </div>
        );

        return (
          <div
            key={item.href || item.title}
            className="menu-tile-in"
            style={{ '--tile-index': Math.min(index, 8) } as React.CSSProperties}
          >
            {item.disabled ? (
              <div aria-disabled className="h-full">
                {card}
              </div>
            ) : (
              <Link
                href={item.href}
                className="block h-full rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
              >
                {card}
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CompactMenuItem({ item }: { item: MenuItem }) {
  const Icon = item.icon;
  const className = 'flex h-full min-w-0 items-start gap-2.5 rounded-lg border border-card-border bg-card px-3 py-2.5';
  const content = (
    <>
      <span className={cn('grid size-8 shrink-0 place-items-center rounded-md', MENU_TONES[item.tone ?? 'primary'].chip)}>
        <Icon className="size-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-medium leading-snug break-words">{item.title}</span>
        {item.description && (
          <span className="mt-0.5 block text-sm leading-snug break-words text-muted-foreground">{item.description}</span>
        )}
        {item.badge && (
          <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{item.badge}</span>
        )}
        {item.detail}
      </span>
      {!item.disabled && (
        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
      )}
    </>
  );

  return item.disabled ? (
    <div aria-disabled="true" className={className}>{content}</div>
  ) : (
    <Link
      href={item.href}
      className={cn(className, 'group transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none')}
    >
      {content}
    </Link>
  );
}
