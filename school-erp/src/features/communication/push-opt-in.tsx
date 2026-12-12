'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

import { Bell, BellOff, CheckCircle2, Loader2, TriangleAlert } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import {
  enablePushNotifications,
  isPushConfigured,
  PUSH_TEST_ARRIVED,
  testThisBrowser,
  type PushTestStart,
} from '@/features/communication/push';
import { cn } from '@/lib/utils';

/**
 * The one control that turns this browser into a device push can reach.
 *
 * ── Why a family needed its own, and why it is shared ──────────────────────
 * Two different things have to be true before a notice reaches somebody's lock
 * screen, and only one of them was ever askable here.
 *
 * The first is PERMISSION, which belongs to the browser and is granted once per
 * browser per person. The second is the `notification_preferences` row — may the
 * school send me this at all — which the "App" column on the panel above already
 * owns. A reader switching "App" on while the browser has never been asked is
 * agreeing to receive something that physically cannot arrive, and nothing on
 * the screen said so.
 *
 * The grant could only be given from a button on `(dashboard)/settings/profile`,
 * a STAFF route. `syncPushRegistration` deliberately never prompts, so for every
 * parent and every student the permission state stayed `default` for ever and
 * `device_tokens` never saw a single `platform = 'web'` row. This is that button,
 * written once for both shells instead of copied into the portal.
 *
 * ── Why the permission is an external store ────────────────────────────────
 * `Notification.permission` is browser state this component does not own: it
 * does not exist on the server, it changes when the browser's own prompt is
 * answered, and it changes again when somebody edits it in site settings with
 * this page still open. That is the definition of an external store, so it is
 * read through `useSyncExternalStore` rather than copied into state by an
 * effect — which is both the idiomatic answer and what
 * `react-hooks/set-state-in-effect` requires.
 *
 * The server snapshot is `null`, meaning "not yet known", and that renders
 * nothing. A first render that guessed would either flash a button at somebody
 * who has already granted or hide one from somebody who has not.
 */

/** Subscribers to re-read the permission. */
const listeners = new Set<() => void>();

function announce() {
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);

  /*
   * The browser's own change event, where it is available. Chrome and Safari
   * expose notification permission through the Permissions API, so a reader who
   * switches it off in site settings sees this panel correct itself instead of
   * continuing to claim the device is set up. Firefox does not implement
   * `permissions.query` for notifications, hence the catch and the `announce`
   * path for our own prompt.
   */
  let status: PermissionStatus | undefined;
  void navigator.permissions
    ?.query({ name: 'notifications' as PermissionName })
    .then((result) => {
      status = result;
      result.addEventListener('change', onChange);
    })
    .catch(() => undefined);

  return () => {
    listeners.delete(onChange);
    status?.removeEventListener('change', onChange);
  };
}

/** A primitive, so returning it on every call cannot loop. */
function readPermission(): NotificationPermission {
  // No Notification API at all — an old browser, or an iOS page that has not
  // been added to the Home Screen. Reported as denied: there is nothing to ask.
  return typeof Notification === 'undefined' ? 'denied' : Notification.permission;
}

function readOnServer(): null {
  return null;
}

export function PushDeviceOptIn({ className }: { className?: string }) {
  const permission = useSyncExternalStore(subscribe, readPermission, readOnServer);
  const [working, setWorking] = useState(false);
  const configured = isPushConfigured();

  const enable = useCallback(async () => {
    setWorking(true);
    const result = await enablePushNotifications();
    setWorking(false);

    // Whatever happened, the browser's own permission has the last word — so
    // the panel re-reads it rather than being told what to display.
    announce();

    switch (result.status) {
      case 'registered':
        toast.success('This device will now receive notifications.');
        return;
      case 'denied':
        // The browser remembers a refusal, and no amount of asking again will
        // reopen the prompt — so the message has to point at site settings.
        toast.error('Your browser blocked notifications. Allow them in site settings, then retry.');
        return;
      case 'unsupported':
        toast.error('This browser cannot receive notifications.');
        return;
      case 'not-configured':
        toast.error('Notifications are not set up on this deployment.');
        return;
      default:
        toast.error(result.message ?? 'Could not switch notifications on.');
    }
  }, []);

  // Nothing to offer: either the deployment has no Firebase keys, or the effect
  // has not reported yet.
  if (!configured || permission === null) return null;

  if (permission === 'granted') {
    return <PushTest className={className} />;
  }

  if (permission === 'denied') {
    return (
      <div
        className={cn(
          'flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground',
          className,
        )}
      >
        <BellOff className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p>
          This browser is blocking notifications. To switch them on, allow notifications for this
          site in your browser settings and reload.
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2',
        className,
      )}
    >
      <div className="flex items-start gap-2 text-sm">
        <Bell className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="text-muted-foreground">
          Get these on this device even when the page is closed.
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={enable} disabled={working}>
        {working ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Bell className="size-4" aria-hidden />
        )}
        Switch on
      </Button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The test                                                                   */
/* -------------------------------------------------------------------------- */

type TestState =
  | { kind: 'idle' }
  | { kind: 'working' }
  | { kind: 'waiting' }
  | { kind: 'arrived' }
  | { kind: 'lost' }
  | { kind: 'failed'; message: string; hint: string | null };

/** How long to wait for the test to arrive before saying it has not. */
const ARRIVAL_WAIT_MS = 30_000;

/**
 * What to do about a failed test, in words the reader can act on or pass on.
 *
 * The setup failures name the setting a platform administrator has to fix,
 * because a parent who sees one can only screenshot it and send it on.
 */
function hintFor(result: Extract<PushTestStart, { status: 'failed' }>): string | null {
  if (result.stage === 'register') {
    const message = result.message;
    if (/permission/i.test(message)) {
      return 'The browser is blocking notifications for this site. Allow them in site settings, then reload.';
    }
    // The browser decodes the VAPID key itself, so a malformed one fails here,
    // before Firebase is ever asked.
    if (/atob|applicationServerKey|vapid/i.test(message)) {
      return 'This site’s push key is not valid. Ask your platform administrator to check NEXT_PUBLIC_FIREBASE_VAPID_KEY against Firebase console → Project settings → Cloud Messaging → Web Push certificates.';
    }
    if (/push service|AbortError|Registration failed|incognito/i.test(message)) {
      return 'Chrome could not reach its push service. This happens in Incognito and Guest windows, and on networks or VPNs that block Google’s push service. Try a normal window, or another network.';
    }
    if (/token-subscribe|installations|API key|credential|PERMISSION_DENIED|40[13]/i.test(message)) {
      return 'Firebase refused this site’s web keys. Ask your platform administrator to check the NEXT_PUBLIC_FIREBASE_* keys and the VAPID key, and that the API key allows this domain.';
    }
    return null;
  }

  switch (result.code) {
    case 'not-configured':
      return 'The server cannot send notifications yet. Ask your platform administrator to set FIREBASE_SERVICE_ACCOUNT.';
    case 'auth':
    case 'UNAUTHENTICATED':
    case 'PERMISSION_DENIED':
    case 'THIRD_PARTY_AUTH_ERROR':
      return 'Google refused the server’s Firebase key. Ask your platform administrator to check FIREBASE_SERVICE_ACCOUNT and that the Cloud Messaging API is on for that Firebase project.';
    case 'SENDER_ID_MISMATCH':
      return 'The server’s Firebase key belongs to a different Firebase project from this site’s web keys. FIREBASE_SERVICE_ACCOUNT and the NEXT_PUBLIC_FIREBASE_* keys must come from the same project.';
    case 'UNREGISTERED':
    case 'NOT_FOUND':
      return 'Firebase no longer recognises this browser, so its registration has been removed. Reload the page and test again.';
    case 'INVALID_ARGUMENT':
      return 'Firebase rejected this browser’s registration and it has been removed. Reload and test again. If it fails the same way, the web keys and the server key are probably from different Firebase projects.';
    case 'QUOTA_EXCEEDED':
    case 'UNAVAILABLE':
    case 'INTERNAL':
      return 'Firebase is busy. Try again in a minute.';
    default:
      return null;
  }
}

function failureOf(result: Exclude<PushTestStart, { status: 'sent' }>): TestState {
  switch (result.status) {
    case 'not-configured':
      return { kind: 'failed', message: 'Notifications are not set up on this deployment.', hint: null };
    case 'unsupported':
      return { kind: 'failed', message: 'This browser cannot receive notifications.', hint: null };
    case 'not-allowed':
      return {
        kind: 'failed',
        message: 'This browser is not allowing notifications for this site.',
        hint: 'Allow them in site settings, then reload.',
      };
    case 'failed':
      return { kind: 'failed', message: result.message, hint: hintFor(result) };
  }
}

/**
 * The granted state, with a way to prove it.
 *
 * "Allowed" is only the browser's half. Registering can still fail, Firebase
 * can still refuse, and the computer can still hide the popup, and before this
 * the panel said "set up" through all of them. The test registers this browser
 * afresh, sends it one push, and then waits for that push to reach the page. So
 * it can tell the reader which of those happened: refused (and why), sent but
 * never arrived, or arrived. If it arrived and no popup appeared, the computer
 * is hiding Chrome's notifications.
 */
function PushTest({ className }: { className?: string }) {
  const [state, setState] = useState<TestState>({ kind: 'idle' });
  /** Detaches the current run's listener and timer. */
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => () => stop.current?.(), []);

  const run = useCallback(async () => {
    stop.current?.();
    setState({ kind: 'working' });

    /*
     * Listening starts before the send. Firebase can deliver the push before
     * the server action's answer gets back, and an arrival that came before
     * anybody listened would read as "never arrived".
     */
    let arrived = false;
    const onArrive = () => {
      arrived = true;
      setState({ kind: 'arrived' });
    };
    const detach = () => window.removeEventListener(PUSH_TEST_ARRIVED, onArrive);
    window.addEventListener(PUSH_TEST_ARRIVED, onArrive);
    stop.current = detach;

    const result = await testThisBrowser();
    if (result.status !== 'sent') {
      detach();
      setState(failureOf(result));
      return;
    }
    if (arrived) return;

    setState({ kind: 'waiting' });
    // The listener stays attached past this: a push that turns up late still
    // turns "not arrived" into "arrived".
    const timer = window.setTimeout(() => {
      if (!arrived) setState({ kind: 'lost' });
    }, ARRIVAL_WAIT_MS);
    stop.current = () => {
      detach();
      window.clearTimeout(timer);
    };
  }, []);

  const busy = state.kind === 'working' || state.kind === 'waiting';

  return (
    <div className={cn('space-y-2', className)}>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-success/40 bg-success/5 px-3 py-2">
        <div className="flex items-center gap-2 text-sm">
          <Bell className="size-4 shrink-0 text-success-strong" aria-hidden />
          <span>Notifications are allowed in this browser.</span>
        </div>
        <Button variant="outline" size="sm" onClick={run} disabled={busy}>
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Bell className="size-4" aria-hidden />}
          Send a test
        </Button>
      </div>

      <div aria-live="polite">
        {state.kind === 'working' ? (
          <p className="px-1 text-sm text-muted-foreground">
            Registering this browser and sending a test. The first time can take 15 seconds.
          </p>
        ) : state.kind === 'waiting' ? (
          <p className="px-1 text-sm text-muted-foreground">
            Sent. Waiting for it to reach this browser…
          </p>
        ) : state.kind === 'arrived' ? (
          <TestNote tone="success" title="It reached this browser. A notification should be on your screen now.">
            <p>No pop-up? Your computer is hiding it:</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>
                Windows: Settings → System → Notifications. Turn on Notifications and Google Chrome,
                and turn off Do not disturb. Missed ones are in the notification centre (Windows
                key + N).
              </li>
              <li>Mac: System Settings → Notifications → Google Chrome → Allow notifications.</li>
            </ul>
          </TestNote>
        ) : state.kind === 'lost' ? (
          <TestNote tone="warning" title="Firebase accepted the test, but it has not reached this browser.">
            <ul className="list-disc space-y-0.5 pl-5">
              <li>Incognito and Guest windows cannot receive notifications. Use a normal window.</li>
              <li>
                A VPN, firewall or office network may block Google’s push service. Try another
                network.
              </li>
              <li>Close every tab of this site, open it again, and send another test.</li>
            </ul>
          </TestNote>
        ) : state.kind === 'failed' ? (
          <TestNote tone="warning" title="The test could not be sent.">
            <p className="break-words font-mono text-xs">{state.message}</p>
            {state.hint ? <p>{state.hint}</p> : null}
          </TestNote>
        ) : null}
      </div>
    </div>
  );
}

function TestNote({
  tone,
  title,
  children,
}: {
  tone: 'success' | 'warning';
  title: string;
  children: React.ReactNode;
}) {
  const Icon = tone === 'success' ? CheckCircle2 : TriangleAlert;
  return (
    <div
      className={cn(
        'flex items-start gap-2 rounded-lg border px-3 py-2 text-sm',
        tone === 'success' ? 'border-success/40 bg-success/5' : 'border-warning/40 bg-warning/5',
      )}
    >
      <Icon
        className={cn(
          'mt-0.5 size-4 shrink-0',
          tone === 'success' ? 'text-success-strong' : 'text-warning-strong',
        )}
        aria-hidden
      />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{title}</p>
        <div className="space-y-1 text-muted-foreground">{children}</div>
      </div>
    </div>
  );
}
