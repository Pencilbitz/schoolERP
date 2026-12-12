'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { LogoMark } from '@/features/auth/brand-mark';
import { cn } from '@/lib/utils';

/**
 * The route indicator: a jade line across the top of the window while a page is
 * on its way, and — only if the wait runs long — a radar chip under it.
 *
 * ── Why this is not just `loading.tsx` ─────────────────────────────────────
 * The shells already have skeletons, and they answer a different question. A
 * skeleton says "this region will be a table"; it appears *inside* the page and
 * only once the router has committed to the new route. Between the click and
 * that commit — the RSC round trip, which on a cold route in dev is seconds and
 * in production is still a real wait — nothing on screen moves at all, and the
 * previous page keeps looking clickable. People click again. This is the line
 * that covers that gap, and it is at the top of the window because that is
 * where a browser has put "still fetching" for thirty years.
 *
 * ── How a navigation is detected ───────────────────────────────────────────
 * Two signals, because neither one alone spans the whole wait:
 *
 *   1. A click on an in-app link (and `popstate`, for back/forward) starts it.
 *      That covers the part BEFORE the URL changes, which is the part no
 *      skeleton can show.
 *   2. A mounted `<RouteBusy />` holds it. That component lives in each shell's
 *      `loading.tsx`, so it is mounted for exactly as long as React is showing
 *      that segment's fallback — which covers the part AFTER the URL changes.
 *
 * The bar is busy while either is true, so a navigation reads as one continuous
 * wait instead of two halves with a gap between them. `RouteBusy` is also what
 * makes a *programmatic* `router.push` show the bar without every call site
 * having to say so: no click was seen, but the fallback still mounts.
 *
 * Nothing here is on the render path of a page — it is one fixed element in the
 * root providers, so it survives the navigation it is reporting on. A component
 * that unmounted when the route changed could not draw the end of its own
 * progress.
 */

/* -------------------------------------------------------------------------- */
/* The store                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Module state rather than context: `RouteBusy` renders inside the route being
 * navigated to, `RouteProgress` renders in the providers above it, and the
 * click listener is not in React at all. A context provider spanning all three
 * would have to sit at the root and re-render the entire tree on every tick.
 */
const subscribers = new Set<() => void>();

/** A navigation was started and the URL has not changed yet. */
let pending = false;
/** How many suspense fallbacks are on screen (see `RouteBusy`). */
let holds = 0;
let lastPublished = false;
let giveUp: ReturnType<typeof setTimeout> | null = null;

function publish() {
  const busy = pending || holds > 0;
  if (busy === lastPublished) return;
  lastPublished = busy;
  for (const notify of subscribers) notify();
}

function subscribeToRouteProgress(notify: () => void) {
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
  };
}

/**
 * `lastPublished` and not a fresh `pending || holds > 0`: `useSyncExternalStore`
 * compares snapshots by identity on every render, and the value it is given
 * must only change when a subscriber has been told it did.
 */
function readRouteBusy() {
  return lastPublished;
}

/** The server renders nothing in flight — there is no navigation to report on. */
function routeBusyOnServer() {
  return false;
}

/**
 * Say that a navigation has begun.
 *
 * Exported for the rare caller that navigates without a click and without a
 * fallback to hold the bar — a `router.push` on a route with no `loading.tsx`.
 * Most code never needs it.
 */
export function startRouteProgress() {
  pending = true;
  /**
   * The escape hatch, and it is load-bearing. A click can be intercepted by
   * something that decides not to navigate after all (a confirm dialog, a
   * disabled form), and then no URL change is ever coming. Without this the bar
   * would sit at 90% for the rest of the session — which is a worse lie than
   * showing nothing, because it says the app is working when it is idle.
   */
  if (giveUp) clearTimeout(giveUp);
  giveUp = setTimeout(() => {
    giveUp = null;
    pending = false;
    publish();
  }, 20_000);
  publish();
}

/** The URL has changed: the first half of the wait is over. */
function commitRouteProgress() {
  if (giveUp) {
    clearTimeout(giveUp);
    giveUp = null;
  }
  pending = false;
  publish();
}

/**
 * Marks a shell's `loading.tsx` as on screen. Rendered by `RouteBusy`, whose
 * mount and unmount bracket the fallback exactly.
 */
function holdRouteProgress() {
  holds += 1;
  publish();
  return () => {
    holds = Math.max(0, holds - 1);
    publish();
  };
}

/**
 * Put this in a `loading.tsx` next to the skeleton. It draws nothing; it tells
 * the top bar to keep running for as long as this fallback is what the user is
 * looking at.
 */
export function RouteBusy() {
  useEffect(() => holdRouteProgress(), []);
  return null;
}

/* -------------------------------------------------------------------------- */
/* The bar                                                                    */
/* -------------------------------------------------------------------------- */

/** Long enough that a fast navigation never flashes a bar at all. */
const SHOW_AFTER_MS = 220;
/** Long enough that the radar chip means "this one is slow", not "this one is". */
const RADAR_AFTER_MS = 1_200;

function isPlainLeftClick(event: MouseEvent) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function RouteProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const busy = useSyncExternalStore(
    subscribeToRouteProgress,
    readRouteBusy,
    routeBusyOnServer,
  );
  const [shown, setShown] = useState(false);
  const [value, setValue] = useState(0);
  const [slow, setSlow] = useState(false);

  /**
   * The click listener, in the CAPTURE phase on the document.
   *
   * Capture because it is the only phase whose ordering against React's own
   * delegated handler is knowable: React 19 attaches to the document too, so a
   * bubble-phase listener here would fire before or after Next's `Link` handler
   * depending on registration order, which is not something this file controls.
   */
  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || !isPlainLeftClick(event)) return;

      const anchor = (event.target as Element | null)?.closest?.('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.hasAttribute('download')) return;
      if (anchor.target && anchor.target !== '_self') return;

      const url = new URL(anchor.href, window.location.href);
      // A `mailto:`, a `tel:` or another host leaves the app; the browser draws
      // its own indicator for those, and ours would never be told to stop.
      if (url.origin !== window.location.origin) return;

      // Same address: an in-page anchor or a link back to where we already are.
      // Neither re-renders a route, so neither has an end for the bar to wait
      // for — this is the check that would otherwise leave it stuck.
      const here = window.location.pathname + window.location.search;
      if (url.pathname + url.search === here) return;

      startRouteProgress();
    }

    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', startRouteProgress);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', startRouteProgress);
    };
  }, []);

  /**
   * The URL changed, so the router has committed.
   *
   * This does NOT end the bar on its own — if the new route is suspended, its
   * `RouteBusy` has already mounted and is holding. Effects run children-first,
   * and this component sits above `children` in the providers, so the hold is
   * always registered before this line clears the click. Reversing that order
   * would blink the bar off and on again mid-navigation.
   */
  const first = useRef(true);
  const key = `${pathname}?${search.toString()}`;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    commitRouteProgress();
  }, [key]);

  useEffect(() => {
    if (busy) {
      const appear = setTimeout(() => {
        setShown(true);
        /**
         * Seeded only from rest. Click a second link while the last bar is
         * still fading and this effect re-runs with the width part-way along —
         * snapping it back to 12 would rewind a line that is reporting one
         * continuous wait. Two navigations in a row are two things the same
         * person is waiting for, so the bar carries on from where it was.
         */
        setValue((v) => (v === 0 ? 12 : v));
      }, SHOW_AFTER_MS);
      const radar = setTimeout(() => setSlow(true), RADAR_AFTER_MS);
      /**
       * It creeps toward 92 and never reaches it. The width is not a
       * measurement — a server render has no progress to report — so the honest
       * shape is one that always moves and never claims to be finished. Each
       * step closes a fixed fraction of what is left, which is fast at the
       * start, where most navigations end, and visibly patient after that.
       */
      const tick = setInterval(() => {
        setValue((v) => (v >= 92 ? v : v + Math.max(0.5, (92 - v) * 0.12)));
      }, 240);
      return () => {
        clearTimeout(appear);
        clearTimeout(radar);
        clearInterval(tick);
      };
    }

    /**
     * Done, in two beats rather than one. The bar holds at its full width long
     * enough to be seen arriving there, then fades; the reset comes after the
     * fade has finished, so nothing on screen is taken away mid-transition —
     * the chip would otherwise vanish on the first frame of a 200ms fade while
     * the line under it was still going.
     */
    const hide = setTimeout(() => setShown(false), 280);
    const reset = setTimeout(() => {
      setSlow(false);
      setValue(0);
    }, 520);
    return () => {
      clearTimeout(hide);
      clearTimeout(reset);
    };
  }, [busy]);

  /**
   * The finished width is derived rather than stored: "not busy, but the run
   * that just ended has not been cleared yet" IS the state that means 100%, and
   * computing it here keeps the effect above free of the synchronous setState
   * that expressing it as state would need.
   */
  const width = busy ? value : value > 0 ? 100 : 0;

  return (
    <div
      // Above the header (z-40) and above a dialog (z-50): a page can be on its
      // way while either is open, and the answer to "is it working?" must not
      // be behind the thing that asked.
      className={cn(
        'pointer-events-none fixed inset-x-0 top-0 z-[70] transition-opacity duration-200',
        shown ? 'opacity-100' : 'opacity-0',
      )}
      aria-hidden={!shown}
    >
      <div className="h-[3px] w-full" data-keep-line>
        <div className="route-progress-bar h-full" style={{ width: `${width}%` }}>
          <span className="route-progress-sheen" />
        </div>
      </div>

      {/* The chip is not a second indicator — it is the same one, admitting the
          wait is long. It says which product is thinking, in that product's own
          mark, rather than showing a generic spinner that could belong to
          anything. `role="status"` announces it once, at the moment the wait
          becomes worth announcing.

          The mark is held still. It used to be drawn in SVG with a sweep
          turning inside it; the logo is one piece of artwork now and there is
          nothing inside it to turn. The motion in this component is the bar
          above, which is the part that actually reports progress — the chip
          only ever said who was thinking, and a logo says that standing still.
       */}
      {slow && (
        // `mt-14` clears the 56px header rather than centring on it. Centred at
        // the top the chip landed squarely on the global search box — the one
        // control somebody is most likely to be reaching for while a page they
        // already asked for is still coming.
        <div className="mt-14 flex justify-center">
          <span
            role="status"
            className="route-progress-chip inline-flex items-center gap-2 rounded-full border border-card-border bg-card/90 px-3 py-1 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur"
          >
            <LogoMark className="size-4" />
            Scanning…
          </span>
        </div>
      )}
    </div>
  );
}
