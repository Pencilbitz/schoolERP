'use client';

import { useEffect } from 'react';
import { toast } from 'sonner';

import { audienceFromPath, notifyKind } from '@/components/feedback/notice';
import {
  Database,
  Gauge,
  Hourglass,
  Loader2,
  Server,
  Wifi,
  WifiOff,
  type LucideIcon,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  ANSWER_UNUSABLE,
  CONNECTION_DROPPED,
  CONNECTION_LOST,
  DIAGNOSIS,
  WAITING,
  type NoticeAudience,
  type SlowCause,
} from '@/lib/actions/failure-copy';
import {
  checkConnection,
  formatMs,
  serverReachable,
  warmConnectionCheck,
  type ConnectionReport,
} from '@/lib/network/connection-check';
import { markExplained } from '@/lib/network/unanswered-action';

/**
 * Tells the user when a save is merely slow, and when it never left the device.
 * Added 2026-09-29.
 *
 * ── Why this watches `fetch` rather than each button ──────────────────────
 *
 * Every other failure in this product is reported by the code that caused it.
 * A slow save has no such code: nothing throws, nothing returns, the action is
 * simply still in flight. The signal exists in exactly one place — the request
 * itself — and Next.js sends every server action as a POST carrying a
 * `next-action` header (`ACTION_HEADER` in
 * `next/dist/client/components/app-router-headers.js`), through the global
 * `fetch` at call time rather than a reference captured at module load
 * (`segment-cache/fetch.js`). So one wrapper here covers all ~1,110 actions,
 * and no call site changes. The alternative — a hook threaded through every
 * `useTransition` in the app — would have been a thousand chances to miss one,
 * and the ones missed would be invisible.
 *
 * Only server actions are watched. RSC navigations are deliberately left to
 * `RouteProgress`: in development those routinely take ten to seventeen seconds
 * because Turbopack is compiling ([[slow-page-loads-are-dev-compile]]), and a
 * toast about it would cry wolf at every click.
 *
 * ── What it never does ────────────────────────────────────────────────────
 *
 * It does not retry, cancel, buffer or alter a single request. The wrapper
 * passes the call straight through and only observes when it settles; a
 * rejection is re-thrown untouched, because Next replays some action failures
 * itself and a watchdog that swallowed one would turn a recoverable save into a
 * silent loss.
 *
 * ── Saying WHY it is slow ─────────────────────────────────────────────────
 *
 * "The server has not answered yet" left the person guessing between their own
 * Wi-Fi, the school's database and a job that is simply big — three problems
 * with three different fixes. So each stage now measures before it explains:
 * a ping times the internet, one trivial query times the database
 * (`lib/network/connection-check`), and the notice names the one that is slow.
 * It still never touches the request being waited on.
 */

/** Long enough that a normal fee action finishes unremarked. */
const SLOW_AFTER = 6_000;
/** Past this, "still working" stops being reassurance and starts being a fib. */
const VERY_SLOW_AFTER = 20_000;

const WAIT_TOAST = 'action-watchdog-wait';
const OFFLINE_TOAST = 'action-watchdog-offline';

/**
 * The patch is installed ONCE per page and never taken back out.
 *
 * It tags itself rather than tracking a module-level "installed" boolean, so
 * that installing twice is a no-op however React chooses to run the effect —
 * development double-invokes it, and a remount of the root provider would
 * otherwise have to get the restore ordering exactly right to avoid either
 * double-counting every request or leaving the native `fetch` in place.
 *
 * Uninstalling is not a thing a root-level provider needs to do at all: the
 * patch belongs to the document, not to a React instance of it, and the page
 * ends when the document does. Cleanup takes the event listeners back out and
 * leaves the wrapper alone.
 *
 * Worth knowing when testing this by hand: none of it is live until hydration
 * finishes. In development that is several seconds after the table has painted,
 * so a check run the moment the page "looks ready" finds a native `fetch` and
 * reads exactly like the watchdog being broken.
 */
const TAG = '__erpActionWatchdog';

/** In-flight count and timers, module-level so the patch outlives any remount. */
const clock: {
  inFlight: number;
  /**
   * Bumped each time the clock starts from idle. A connection check takes a
   * few seconds, and by the time it answers the request it was about may have
   * finished — or a new one started. Painting only when the episode still
   * matches stops a late answer from reopening a toast that was already gone.
   */
  episode: number;
  /** The stage on screen now, so a slow-stage answer cannot paint over the next. */
  stage: 'idle' | 'slow' | 'very_slow';
  slow?: ReturnType<typeof setTimeout>;
  verySlow?: ReturnType<typeof setTimeout>;
} = { inFlight: 0, episode: 0, stage: 'idle' };

const CAUSE_ICONS: Record<SlowCause, LucideIcon> = {
  offline: WifiOff,
  unreachable: WifiOff,
  slow_internet: Wifi,
  slow_database: Database,
  slow_server: Server,
  busy_task: Hourglass,
};

/**
 * Is this one of Next's server-action POSTs?
 *
 * `ACTION_HEADER` is set as a plain object in
 * `router-reducer/reducers/server-action-reducer.js`, but a `Headers` instance
 * and an entry array are both legal `RequestInit.headers`, and a caller other
 * than Next could use either — so all three are read rather than the one shape
 * that happens to be in use today.
 */
function isServerAction(init?: RequestInit): boolean {
  const headers = init?.headers;
  if (!headers) return false;

  if (headers instanceof Headers) return headers.has('next-action');
  if (Array.isArray(headers)) {
    return headers.some(([name]) => name.toLowerCase() === 'next-action');
  }
  return Object.keys(headers).some((name) => name.toLowerCase() === 'next-action');
}

export function ActionWatchdog() {
  useEffect(() => {
    const audience = () => audienceFromPath();

    /* ---------------------------------------------------------------- offline */
    const showOffline = () => {
      const copy = CONNECTION_LOST[audience()];
      toast.error(copy.title, {
        id: OFFLINE_TOAST,
        description: copy.body,
        duration: Infinity,
      });
    };
    const clearOffline = () => toast.dismiss(OFFLINE_TOAST);

    window.addEventListener('offline', showOffline);
    window.addEventListener('online', clearOffline);
    // A page restored from cache while already offline never fires the event.
    if (navigator.onLine === false) showOffline();

    /* ------------------------------------------------------------- slowness */
    installWatch();

    // Development compiles a route on first use, which would make the first
    // real check report a slow connection. Production routes are prebuilt.
    let warm: ReturnType<typeof setTimeout> | undefined;
    if (process.env.NODE_ENV === 'development') {
      warm = setTimeout(warmConnectionCheck, 4_000);
    }

    return () => {
      if (warm) clearTimeout(warm);
      window.removeEventListener('offline', showOffline);
      window.removeEventListener('online', clearOffline);
    };
  }, []);

  return null;
}

function clearTimers() {
  if (clock.slow) clearTimeout(clock.slow);
  if (clock.verySlow) clearTimeout(clock.verySlow);
  clock.slow = undefined;
  clock.verySlow = undefined;
}

/* -------------------------------------------------------------------------- */
/* The waiting notice                                                          */
/* -------------------------------------------------------------------------- */

/** The measured figures, small and muted — the evidence behind the sentence. */
function Readings({ report }: { report: ConnectionReport }) {
  const internet =
    report.cause === 'offline'
      ? 'offline'
      : report.cause === 'unreachable'
        ? 'no answer'
        : report.pingMs !== undefined
          ? formatMs(report.pingMs)
          : null;

  const database =
    report.dbMs !== undefined
      ? formatMs(report.dbMs)
      : report.cause === 'slow_database'
        ? 'no answer'
        : null;

  if (!internet && !database) return null;

  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
      {internet && (
        <span className="inline-flex items-center gap-1">
          <Gauge className="size-3" aria-hidden />
          Internet {internet}
        </span>
      )}
      {database && (
        <span className="inline-flex items-center gap-1">
          <Database className="size-3" aria-hidden />
          Database {database}
        </span>
      )}
    </p>
  );
}

function WaitBody({
  which,
  audience,
  report,
}: {
  which: 'slow' | 'very_slow';
  audience: NoticeAudience;
  report?: ConnectionReport;
}) {
  const waiting = WAITING[which][audience];
  const found = report ? DIAGNOSIS[report.cause][audience] : null;
  const CauseIcon = report ? CAUSE_ICONS[report.cause] : null;

  return (
    <div className="space-y-1.5">
      {found && CauseIcon ? (
        <p className="flex items-start gap-1.5 text-foreground/80">
          <CauseIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{found.reason}</span>
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-muted-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
          Checking your internet connection…
        </p>
      )}
      <p className="text-foreground/80">{waiting.body}</p>
      {report && <Readings report={report} />}
    </div>
  );
}

/**
 * Paint one stage of the wait — first as "checking", then with the finding.
 *
 * One id for both stages, so the second REPLACES the first rather than
 * stacking a contradiction next to it. The slow stage stays a loading toast
 * whatever the finding, because the spinner is what says "still going, leave
 * it alone"; the twenty-second stage is a warning, as before.
 */
function paintStage(which: 'slow' | 'very_slow', report?: ConnectionReport) {
  const audience = audienceFromPath();
  const title = report ? DIAGNOSIS[report.cause][audience].title : WAITING[which][audience].title;
  const description = <WaitBody which={which} audience={audience} report={report} />;

  if (which === 'slow') {
    toast.loading(title, { id: WAIT_TOAST, description, duration: Infinity });
    return;
  }

  const Icon = report ? CAUSE_ICONS[report.cause] : Hourglass;
  toast.warning(title, {
    id: WAIT_TOAST,
    description,
    icon: <Icon className="size-4" />,
    duration: Infinity,
  });
}

function stage(which: 'slow' | 'very_slow') {
  clock.stage = which;
  const episode = clock.episode;
  paintStage(which);

  void checkConnection().then(
    (report) => {
      // The request finished, a new one started, or the next stage took over
      // while the check was running: this finding is about a wait that is over.
      if (clock.inFlight === 0 || clock.episode !== episode || clock.stage !== which) return;
      paintStage(which, report);
    },
    () => {
      // A check that cannot run leaves the plain waiting notice in place.
    },
  );
}

function started() {
  clock.inFlight += 1;
  if (clock.inFlight > 1) return; // one clock, however many actions are running
  clock.episode += 1;
  clock.slow = setTimeout(() => stage('slow'), SLOW_AFTER);
  clock.verySlow = setTimeout(() => stage('very_slow'), VERY_SLOW_AFTER);
}

function settled() {
  clock.inFlight = Math.max(0, clock.inFlight - 1);
  if (clock.inFlight > 0) return;
  clearTimers();
  clock.stage = 'idle';
  toast.dismiss(WAIT_TOAST);
}

/* -------------------------------------------------------------------------- */
/* A request that died in transit                                              */
/* -------------------------------------------------------------------------- */

/**
 * Its own id, not the offline banner's: the `online` event dismisses that one,
 * and this notice's "check before trying again" matters most exactly when the
 * connection has just come back.
 */
const DROPPED_TOAST = 'action-watchdog-dropped';

function paintDropped(which: 'lost' | 'interrupted' | 'checking') {
  const audience = audienceFromPath();
  const copy = CONNECTION_DROPPED[which === 'checking' ? 'lost' : which][audience];
  const title = which === 'checking' ? 'Connection problem' : copy.title;

  toast.error(title, {
    id: DROPPED_TOAST,
    icon: <WifiOff className="size-4 text-destructive" />,
    duration: Infinity,
    description: (
      <div className="space-y-1.5">
        <p className="text-foreground/80">{copy.body}</p>
        {which === 'checking' ? (
          <p className="flex items-center gap-1.5 text-muted-foreground">
            <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
            Checking your internet connection…
          </p>
        ) : (
          <p className="text-muted-foreground">{copy.next}</p>
        )}
      </div>
    ),
  });
}

/**
 * The fetch itself rejected — the request did not get an answer back.
 *
 * `navigator.onLine === false` is trusted when it says so: the device knows it
 * has no network. Anything else is checked, because "online" only means an
 * adapter is up. Either way the notice keeps "may or may not have been saved":
 * a request that dies in transit can have reached the server first.
 */
async function explainDrop() {
  if (navigator.onLine === false) {
    notifyKind('offline', { id: OFFLINE_TOAST });
    return;
  }
  paintDropped('checking');
  const reachable = await serverReachable().catch(() => false);
  paintDropped(reachable ? 'interrupted' : 'lost');
}

/* -------------------------------------------------------------------------- */
/* An answer that is not an answer                                             */
/* -------------------------------------------------------------------------- */

const SESSION_TOAST = 'action-watchdog-session';
const UPDATED_TOAST = 'action-watchdog-updated';
const GARBLED_TOAST = 'action-watchdog-garbled';

/** `RSC_CONTENT_TYPE_HEADER` and `NEXT_ACTION_NOT_FOUND_HEADER` in `app-router-headers.js`. */
const RSC_CONTENT_TYPE = 'text/x-component';
const ACTION_NOT_FOUND = 'x-nextjs-action-not-found';

/**
 * The server answered, but Next is about to throw because the answer is not an
 * action result (`server-action-reducer.js`: no `text/x-component`, no
 * `x-action-redirect`). Which of three it was is only visible HERE, on the
 * response — by the time the error reaches `useTransition` it is one generic
 * sentence. So this says it, and `@/hooks/use-transition` keeps the page.
 *
 * Read, never altered: the response goes on to Next exactly as it arrived.
 */
function explainAnswer(response: Response) {
  /*
   * First, and before the not-found header: the proxy redirects a request with
   * no live session to /login — the idle sign-out does exactly this — and
   * `fetch` follows it. Whatever /login then says about an action it does not
   * hold, the truth is that the person was signed out.
   */
  if (response.redirected && pathOf(response.url) === '/login') {
    notifyKind('session', { id: SESSION_TOAST });
    return;
  }

  if (response.headers.get(ACTION_NOT_FOUND) === '1') {
    paintUnusable('updated');
    return;
  }

  const type = response.headers.get('content-type') ?? '';
  if (type.startsWith(RSC_CONTENT_TYPE) || response.headers.has('x-action-redirect')) return;

  paintUnusable('garbled');
}

function pathOf(url: string): string | null {
  try {
    return new URL(url).pathname;
  } catch {
    return null;
  }
}

function paintUnusable(which: 'updated' | 'garbled') {
  const copy = ANSWER_UNUSABLE[which][audienceFromPath()];
  toast.error(copy.title, {
    id: which === 'updated' ? UPDATED_TOAST : GARBLED_TOAST,
    icon: <Server className="size-4 text-destructive" />,
    duration: Infinity,
    description: (
      <div className="space-y-1.5">
        <p className="text-foreground/80">{copy.body}</p>
        <p className="text-muted-foreground">{copy.next}</p>
      </div>
    ),
    // Reloading IS the fix for a stale tab. For an error page it is only one
    // of the things to check, so that one is left to the person.
    ...(which === 'updated'
      ? {
        action: (
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            Reload
          </Button>
        ),
      }
      : {}),
  });
}

/** A request cancelled on purpose (navigating away, a superseded call) is not a fault. */
function isAbort(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

function installWatch() {
  const current = window.fetch as typeof window.fetch & { [TAG]?: true };
  if (current[TAG]) return;

  const patched = function patchedFetch(input: RequestInfo | URL, init?: RequestInit) {
    if (!isServerAction(init)) return current(input, init);

    started();
    return current(input, init).then(
      (response) => {
        settled();
        explainAnswer(response);
        return response;
      },
      (error: unknown) => {
        settled();
        /*
         * A rejected fetch is the network, never the database — a slow
         * database still sends an answer. This used to fall back to the
         * `timeout` notice ("The database did not answer") whenever the device
         * claimed to be online, which blamed the one part that was working.
         *
         * `navigator.onLine === false` still gets the plain offline notice: the
         * device knows it is disconnected. Otherwise the server is pinged, and
         * the notice says whether the internet is down or merely blinked —
         * both with "check before retrying", because a request that died on
         * the way back may have been saved.
         */
        if (!isAbort(error)) {
          // Explained here, so `useTransition` keeps the page without a second notice.
          markExplained(error);
          void explainDrop();
        }
        throw error;
      },
    );
  } as typeof window.fetch & { [TAG]?: true };

  patched[TAG] = true;
  window.fetch = patched;
}
