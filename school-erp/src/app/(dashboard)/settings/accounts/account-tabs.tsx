'use client';

import { motion } from 'framer-motion';
import { AlertTriangle, IdCard, Users, type AppIcon } from '@/components/icon-set';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useRef, useState, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The two desks that mint a login, with the open one written into the address.
 *
 * Parents used to live at /settings/parents, a screen apart from the staff desk
 * even though both do the same job: turn a person already on the roll into
 * somebody who can sign in. Two addresses meant two places to look for "how do I
 * give this family a password", and the answer depended on which one you
 * happened to open. They are one screen now.
 *
 * ── Why this is a pair of cards and not a tab strip ────────────────────────
 * A strip of two words asks the reader to already know the difference between
 * them, and the difference here is the thing people get wrong: a staff account
 * is one person, a parent account is one MOBILE NUMBER and covers every child on
 * it. So each desk states what it mints, and how many exist, on the control that
 * opens it — the sentence that used to be a banner above the tabs is now on the
 * button it describes.
 *
 * ── Why the address carries the tab ────────────────────────────────────────
 * An address is the only way another page can hand somebody to a specific desk.
 * The settings catalogue, the student and staff setup checklists and the old
 * /settings/parents address all point at `?tab=parents`, and each of those is a
 * link rather than a sentence telling the reader to press a tab.
 *
 * `replace` rather than `push`: flicking between desks is not two things to
 * press Back through.
 *
 * ── Why both panels stay mounted ───────────────────────────────────────────
 * A generated password exists in readable form for exactly one moment — the
 * results panel of the run that created it, which nothing can rebuild. Radix's
 * tabs unmount the panel you leave, so a flick to the other desk to check a
 * spelling would have thrown four hundred credentials away. The inactive panel
 * is hidden, not destroyed.
 */

/*
  An "All users" tab sat third here from 2026-12-03 until it was taken out on
  2026-12-04. An old `?tab=users` link lands on Staff.
*/
const TABS = ['staff', 'parents'] as const;
type TabKey = (typeof TABS)[number];

function normalise(value: string | null | undefined): TabKey {
  return TABS.includes(value as TabKey) ? (value as TabKey) : 'staff';
}

interface DeskMeta {
  key: TabKey;
  title: string;
  /** What this desk mints, in the words that keep it apart from the other. */
  detail: string;
  icon: AppIcon;
  count: number;
  /** How many of `count` can already sign in — the tally beside the title. */
  active: number;
  /** A hole worth naming on the button itself, or null when there is none. */
  alert: string | null;
}

export function AccountTabs({
  initial,
  staffCount,
  staffActive,
  parentCount,
  parentActive,
  parentAlert,
  staff,
  parents,
}: {
  initial: string | undefined;
  staffCount: number;
  staffActive: number;
  parentCount: number;
  parentActive: number;
  parentAlert: string | null;
  staff: ReactNode;
  parents: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [tab, setTab] = useState<TabKey>(normalise(initial));
  const strip = useRef<HTMLDivElement>(null);

  /*
    Local state moves the cards instantly; the URL still wins when something
    ELSE changes it — a link from the catalogue, the Back button. Reconciled
    during render rather than in an effect, which would show the wrong desk for
    one frame.

    `seen` is the last value read OFF the address, and nothing else may write it.
    Recording the clicked desk there instead — which is what this looked like at
    first — makes the click revert itself: `setTab` re-renders immediately, but
    `router.replace` is a transition that in dev waits on a Turbopack compile, so
    that render still reads the OLD `?tab` off the address, disagrees with the
    desk just recorded, and "restores" the desk you clicked away from. It comes
    back seconds later when the transition lands, which reads as a page that
    ignores the first press and then changes its mind.
  */
  const fromUrl = normalise(params.get('tab'));
  const [seen, setSeen] = useState(fromUrl);
  if (seen !== fromUrl) {
    setSeen(fromUrl);
    setTab(fromUrl);
  }

  function choose(value: TabKey) {
    setTab(value);
    const query = new URLSearchParams(params.toString());
    query.set('tab', value);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  }

  /** Left/right walk the strip, which is what a tablist is expected to do. */
  function onKeyDown(event: React.KeyboardEvent) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
    choose(next);
    strip.current?.querySelector<HTMLButtonElement>(`#desk-${next}`)?.focus();
  }

  const desks: DeskMeta[] = [
    {
      key: 'staff',
      title: 'Staff',
      detail: 'One login per employee, named after the employee number.',
      icon: IdCard,
      count: staffCount,
      active: staffActive,
      alert: null,
    },
    {
      key: 'parents',
      title: 'Parents',
      detail: 'One login per mobile number, covering every child on it.',
      icon: Users,
      count: parentCount,
      active: parentActive,
      alert: parentAlert,
    },
  ];

  return (
    <div className="space-y-5">
      <div
        ref={strip}
        role="tablist"
        aria-label="Account desks"
        onKeyDown={onKeyDown}
        className="grid gap-3 sm:grid-cols-2"
      >
        {desks.map((desk, index) => {
          const open = desk.key === tab;
          const Icon = desk.icon;
          return (
            <motion.button
              key={desk.key}
              id={`desk-${desk.key}`}
              type="button"
              role="tab"
              aria-selected={open}
              aria-controls={`desk-panel-${desk.key}`}
              tabIndex={open ? 0 : -1}
              onClick={() => choose(desk.key)}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: index * 0.04, ease: 'easeOut' }}
              className={cn(
                'group relative flex items-center gap-3 overflow-hidden rounded-xl border p-4 text-left',
                'transition-[background-color,border-color,box-shadow] outline-none',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background',
                open
                  ? 'border-primary/40 bg-primary-subtle/40 shadow-sm'
                  : 'border-border bg-card hover:border-border/60 hover:bg-accent/25',
              )}
            >
              {/* The rail that says which desk is open, read before any word is. */}
              <span
                className={cn(
                  'absolute inset-y-0 left-0 w-1 transition-colors',
                  open ? 'bg-primary' : 'bg-transparent',
                )}
                aria-hidden
              />

              <span
                className={cn(
                  'flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors',
                  open
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground group-hover:text-foreground',
                )}
              >
                <Icon className="size-5" aria-hidden />
              </span>

              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className="font-semibold">{desk.title}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {desk.active} of {desk.count} can sign in
                  </span>
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                  {desk.detail}
                </span>
                {desk.alert && (
                  <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-warning-subtle px-2 py-0.5 text-[11px] font-medium text-warning-foreground">
                    <AlertTriangle className="size-3" aria-hidden />
                    {desk.alert}
                  </span>
                )}
              </span>

              <span
                className={cn(
                  'shrink-0 rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums transition-colors',
                  open
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                {desk.count}
              </span>
            </motion.button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id="desk-panel-staff"
        aria-labelledby="desk-staff"
        hidden={tab !== 'staff'}
      >
        {staff}
      </div>
      <div
        role="tabpanel"
        id="desk-panel-parents"
        aria-labelledby="desk-parents"
        hidden={tab !== 'parents'}
      >
        {parents}
      </div>
    </div>
  );
}
