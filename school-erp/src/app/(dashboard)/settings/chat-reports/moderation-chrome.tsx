import { Flag, SlidersHorizontal } from '@/components/icon-set';
import type { AppIcon } from '@/components/icon-set';
import Link from 'next/link';

import { cn } from '@/lib/utils';
import { chip, crown, ink, wash } from '@/lib/hue';
import { MODERATION_TAB_BY_KEY, MODERATION_TAB_DEFS, type ModerationTab } from './tabs';

/**
 * The screen's title card and its rail.
 *
 * A server component, deliberately: the rail is two anchors and nothing on the
 * card has state, so opening a client boundary here would ship the header to
 * the browser to do what an anchor already does. It imports the icons from
 * `@/components/icon-set` directly rather than through `@/components/icons` for the same
 * reason — nothing is being handed across the boundary as a prop.
 *
 * The colour changes with the tab, and that is the point: the queue is ember,
 * the word list is indigo, and a person who has been here twice knows which
 * half of moderation they are looking at before they have read a word. Both
 * come from `lib/hue`, so the crown across the top and the chip the glyph sits
 * in cannot drift into two different colours.
 */

const TAB_ICONS: Record<ModerationTab, AppIcon> = {
  queue: Flag,
  words: SlidersHorizontal,
};

export function ModerationHeader({
  active,
  openCount,
  wordCount,
}: {
  active: ModerationTab;
  openCount: number;
  wordCount: number;
}) {
  const current = MODERATION_TAB_BY_KEY[active];
  const ActiveIcon = TAB_ICONS[active];
  const counts: Record<ModerationTab, number> = { queue: openCount, words: wordCount };

  return (
    <section className="surface-card overflow-hidden">
      {/* Inside the rounding rather than a `border-top`, which would square the
          card's two upper corners off. */}
      <div className="h-[3px] w-full" style={crown(current.hue)} aria-hidden />

      <div className="flex flex-wrap items-start gap-4 px-4 py-4 sm:px-5" style={wash(current.hue)}>
        <span
          className="nav-chip flex size-10 shrink-0 items-center justify-center rounded-lg"
          style={chip(current.hue)}
          aria-hidden
        >
          <ActiveIcon className="size-5" />
        </span>

        {/* The tab's name, not the screen's. The shell above already prints
            "Chat moderation" as the page title, and a card repeating it says
            nothing while pushing the thing that DOES change — which half of
            moderation you are in — down into small grey type. */}
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-xl font-semibold tracking-tight">{current.label}</h2>
          <p className="text-sm text-muted-foreground">{current.blurb}</p>
        </div>
      </div>

      <nav
        className="flex items-center gap-5 overflow-x-auto border-t border-border px-4 sm:gap-6 sm:px-5"
        aria-label="Which half of moderation to work on"
      >
        {MODERATION_TAB_DEFS.map((tab) => {
          const on = tab.key === active;
          return (
            <Link
              key={tab.key}
              href={tab.key === 'queue' ? '/settings/chat-reports' : `/settings/chat-reports?tab=${tab.key}`}
              scroll={false}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'relative -mb-px flex shrink-0 items-center gap-2 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap transition-colors',
                on ? 'text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
              style={on ? { borderBottomColor: ink(tab.hue) } : undefined}
            >
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: ink(tab.hue, on ? 1 : 0.4) }}
                aria-hidden
              />
              {tab.label}
              <span className="text-xs text-muted-foreground tabular-nums">{counts[tab.key]}</span>
            </Link>
          );
        })}
      </nav>
    </section>
  );
}
