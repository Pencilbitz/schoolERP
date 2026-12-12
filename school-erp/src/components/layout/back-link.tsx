'use client';

import { ArrowLeft, ChevronRight, House } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';

import { useBackNavigation, usePreviousPage } from '@/components/layout/nav-trail';
import { NavIcon, navTile, TONE_INK } from '@/components/layout/nav-icon';
import { usePageCrumbs, type PageCrumb } from '@/components/layout/page-trail-context';
import { pathOf } from '@/lib/nav-trail';
import { resolveBack, trailFor, type TrailCrumb } from '@/lib/page-trail';
import { cn } from '@/lib/utils';

/**
 * The way out of a page and the path to it, on one line, on every page.
 *
 * It lives in the shell rather than in `PageHeader` for one reason: sixty-odd
 * screens don't use `PageHeader`, and a back arrow that is present on most pages
 * is worse than one that is present on all of them — the user stops reaching for
 * it. Here it costs a page nothing and cannot be forgotten by a new one.
 *
 * ── One capsule: back, then the path ───────────────────────────────────────
 * The arrow and the trail were two rows: a pill with the arrow and a house,
 * then each page's own breadcrumb under it in its own words, on about half the
 * pages. They answer the same question ("where am I, and how do I get out")
 * so they now sit in one capsule. The arrow is on the left and the path
 * runs right from it, in a line that never wraps. The house moved into the
 * path as its first crumb, which is where a person looks for "home".
 *
 * The path is drawn from the address (`lib/page-trail.ts`), so every page has
 * one and every page's reads the way the menu does: the module wears the same
 * rendered object as its rail tile, and the page you are on is the tinted
 * crumb at the end. A record's name comes from the page's own header, which
 * registers it through `page-trail-context.tsx`.
 *
 * ── Where the arrow goes ───────────────────────────────────────────────────
 * One step up that path: All Receipts goes back to the Fee Counter, and only
 * the Fee Counter goes back to the dashboard. A record returns to the page it
 * was opened from instead. `resolveBack` has the whole rule and the reasons.
 *
 * Both disappear on the shell's index, where there is nothing above the page.
 *
 * ── Carrying the parent's state back with you ───────────────────────────────
 * A page may carry the query its parent list was in under `?back=`, and the
 * arrow restores it when there is no trail to read it from, so a clerk at the
 * fee counter does not re-pick their class after every payment.
 * `features/fees/collect-return.ts` is the worked example; the rule for a
 * caller is to set it only on a page whose parent IS the list it was captured
 * from.
 *
 * `trail={false}` draws the arrow alone, for the console, whose own header
 * already draws the path.
 */
export function BackLink({
  home = '/dashboard',
  trail = true,
  className,
}: {
  home?: string;
  trail?: boolean;
  className?: string;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const previous = usePreviousPage(pathname);
  const step = resolveBack(pathname, home, previous, params.get('back'));
  const goBack = useBackNavigation(step);
  const registered = usePageCrumbs(pathname);
  const pageTitle = useFreshPageTitle(pathname);
  const waiting = useNamingGrace(pathname);

  const crumbs = trail
    ? nameRecords(trailFor(pathname, home), registered, pageTitle, waiting)
    : [];
  const showTrail = crumbs.length > 1;

  if (!step && !showTrail) return null;

  return (
    <div className={cn('flex min-w-0', className)}>
      <div className="border-border/70 bg-card shadow-xs flex max-w-full min-w-0 items-center gap-1 rounded-full border p-1">
        {step && (
          <Link
            href={step.href}
            onClick={goBack}
            title={step.label}
            className="group text-muted-foreground hover:bg-primary/10 hover:text-primary focus-visible:ring-ring inline-flex shrink-0 items-center gap-2 rounded-full py-0.5 pr-3 pl-0.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <span className="bg-primary/10 text-primary group-hover:bg-primary group-hover:text-primary-foreground flex size-6 items-center justify-center rounded-full transition-colors">
              <ArrowLeft
                className="size-3.5 transition-transform group-hover:-translate-x-0.5"
                aria-hidden
              />
            </span>
            <span className="hidden sm:inline">{step.label}</span>
            <span className="sm:hidden">Back</span>
          </Link>
        )}

        {step && showTrail && <span className="bg-border h-5 w-px shrink-0" aria-hidden />}

        {showTrail && <PathTrail crumbs={crumbs} />}
      </div>
    </div>
  );
}

/**
 * How long a record's crumb may wait for its name before it gives up and
 * says "Details". A record page's metadata streams in after the page itself
 * on a client navigation, so for a moment it has no name yet; a shimmer for
 * that moment reads as loading, where a word that then changes reads as a
 * mistake. True on the server and on the first paint too, for the same
 * reason.
 */
function useNamingGrace(pathname: string): boolean {
  const [expiredFor, setExpiredFor] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setExpiredFor(pathname), 1500);
    return () => window.clearTimeout(timer);
  }, [pathname]);
  return expiredFor !== pathname;
}

/** `Aditya Iyengar · SchoolRadar` → `Aditya Iyengar`; the bare site name → null. */
function readPageTitle(): string | null {
  const raw = document.title;
  const cut = raw.lastIndexOf(' · ');
  return cut > 0 ? raw.slice(0, cut).trim() || null : null;
}

function subscribeToTitle(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.head, { subtree: true, childList: true, characterData: true });
  return () => observer.disconnect();
}

/**
 * The tab title THIS page set, or null until it has set one.
 *
 * A record page that draws its own header rather than `PageHeader` never
 * registers a name, but most of them put one in their metadata, which is
 * the tab title. The catch is timing: on a client navigation the tab still
 * shows the previous page's title for a moment, and a student called
 * "Collect Fee" is worse than a placeholder. So the title showing when the
 * address changed is remembered as stale, and only a different one counts.
 */
function useFreshPageTitle(pathname: string): string | null {
  const live = useSyncExternalStore(subscribeToTitle, readPageTitle, () => null);
  const [seen, setSeen] = useState({ path: pathname, stale: live });
  let stale = seen.stale;
  if (seen.path !== pathname) {
    // The render where the address changes runs before the new page commits,
    // so `live` is still the old page's title here.
    setSeen({ path: pathname, stale: live });
    stale = live;
  }
  return live && live !== stale ? live : null;
}

interface NamedCrumb extends Omit<TrailCrumb, 'label'> {
  /** Null only while the page has not named its record yet (see `useNamingGrace`). */
  label: string | null;
}

/**
 * Give the records in a path the names their page knows them by.
 *
 * A level is matched to the page's own crumb with the same address, so
 * /exams/[id]/setup can name the exam in the middle of its path. The page
 * itself takes the header's last unlinked crumb, then the header's title,
 * then the tab title. A page that offers none of them reads "Details",
 * once it has had a moment to speak; until then the crumb shimmers rather
 * than flashing a word that is about to change.
 */
function nameRecords(
  crumbs: TrailCrumb[],
  registered: { crumbs: PageCrumb[]; title?: string } | null,
  pageTitle: string | null,
  waiting: boolean,
): NamedCrumb[] {
  const own = registered?.crumbs ?? [];
  const last = own[own.length - 1];
  return crumbs.map((crumb) => {
    if (crumb.label !== null) return { ...crumb, label: crumb.label };
    const byAddress = own.find((c) => c.href && pathOf(c.href) === crumb.href)?.label;
    const ownName = crumb.current
      ? ((last && !last.href ? last.label : undefined) ?? registered?.title ?? pageTitle)
      : undefined;
    const label = byAddress ?? ownName ?? null;
    return { ...crumb, label: label ?? (waiting ? null : 'Details') };
  });
}

/**
 * The path itself. One line, always: a crumb that runs long truncates rather
 * than wrapping, and on a phone the middle of a deep path folds into an
 * ellipsis so the module and the page you are on stay readable.
 */
function PathTrail({ crumbs }: { crumbs: NamedCrumb[] }) {
  const folds = crumbs.length > 3;

  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-0.5 pr-0.5 text-xs">
        {crumbs.map((crumb, index) => {
          const folded = folds && index > 0 && index < crumbs.length - 1;
          return (
            <li
              key={crumb.href}
              className={cn(
                'flex min-w-0 items-center gap-0.5',
                folded && 'hidden md:flex',
                // The page you are on keeps its room; the levels above it give
                // theirs up first.
                crumb.current ? 'shrink-0 max-w-[60%]' : 'shrink',
              )}
            >
              {index > 0 && (
                <ChevronRight className="text-muted-foreground/45 size-3.5 shrink-0" aria-hidden />
              )}
              <CrumbBody crumb={crumb} />
              {folds && index === 0 && (
                <span className="flex items-center gap-0.5 md:hidden" aria-hidden>
                  <ChevronRight className="text-muted-foreground/45 size-3.5 shrink-0" />
                  <span className="text-muted-foreground px-1">…</span>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function CrumbBody({ crumb }: { crumb: NamedCrumb }) {
  const glyph = crumbGlyph(crumb);
  const name =
    crumb.label ?? (
      <span className="bg-primary/20 block h-2.5 w-16 animate-pulse rounded-full" aria-label="Loading" />
    );

  if (crumb.current) {
    return (
      <span
        aria-current="page"
        className="bg-primary/10 text-primary flex min-w-0 items-center gap-1.5 rounded-full py-1 pr-2.5 pl-2 font-semibold"
      >
        {glyph}
        <span className="truncate">{name}</span>
      </span>
    );
  }

  const body = (
    <>
      {glyph}
      <span className={cn('truncate', crumb.kind === 'home' && 'hidden sm:inline')}>{name}</span>
    </>
  );

  const shape = 'flex min-w-0 max-w-[14rem] items-center gap-1.5 rounded-full px-2 py-1 font-medium';

  if (!crumb.linked) {
    return <span className={cn(shape, 'text-muted-foreground/80')}>{body}</span>;
  }

  return (
    <Link
      href={crumb.href}
      title={crumb.label ?? undefined}
      className={cn(
        shape,
        'text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring transition-colors focus-visible:ring-2 focus-visible:outline-none',
      )}
    >
      {body}
    </Link>
  );
}

/**
 * The mark in front of a crumb: the house for home, the module's own chip and
 * object for the module, and the submenu's glyph for the page you are on.
 * Levels in between go bare, because a row of icons between chevrons reads as
 * ornament rather than as a path.
 */
function crumbGlyph(crumb: NamedCrumb) {
  if (crumb.kind === 'home') {
    return <House className="size-3.5 shrink-0" aria-hidden />;
  }
  if (crumb.kind === 'module' && crumb.module) {
    return (
      <span
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-md',
          navTile(crumb.module.href, crumb.module.tone),
        )}
        aria-hidden
      >
        <NavIcon icon={crumb.module.icon} href={crumb.module.href} className="size-3" />
      </span>
    );
  }
  if (crumb.current && crumb.icon) {
    const Icon = crumb.icon;
    return <Icon className={cn('size-3.5 shrink-0', crumb.tone && TONE_INK[crumb.tone])} aria-hidden />;
  }
  return null;
}
