'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';

import { Bell, Loader2, X } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import { BRAND_COMPANY } from '@/lib/brand';
import { firebaseWebConfig } from '@/lib/env';

/**
 * A strip above every page asking this browser to allow notifications, shown
 * until it does.
 *
 * ── Why this exists beside `PermissionAsk` ───────────────────────────────
 * `PermissionAsk` is a popup once per sign-in, and "Later" puts it away until
 * the next one. People stay signed in for weeks, so one "Later" meant weeks of
 * nothing: on 2026-12-09, 13 of the last 14 chat recipients had no device
 * registered anywhere, so every chat push to them had nowhere to go. This stays
 * on the page while permission is still undecided. Closing it hides it for
 * three days, not for good.
 *
 * Only for the undecided state. A browser that blocked notifications cannot be
 * asked again by any page, and `PermissionAsk` already explains how to undo
 * that; a strip repeating it on every page would only be noise.
 *
 * ── Why the Firebase SDK is not imported here ─────────────────────────────
 * This is in all three shells, so a static import of `push.ts` would put the
 * Firebase SDK in front of every page. It is loaded on the click, as
 * `PermissionAsk` does.
 */

const SNOOZE_KEY = 'schooldemo.push-banner.snoozed-until';
const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;

/** What the strip needs to know, as one primitive so the store cannot loop. */
type View = 'show' | 'hide';

const listeners = new Set<() => void>();

function announce() {
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  // The answer to `PermissionAsk`'s popup, or a change in site settings, must
  // take the strip away without a reload.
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

function snoozed(): boolean {
  try {
    const until = Number(window.localStorage.getItem(SNOOZE_KEY));
    return Number.isFinite(until) && until > Date.now();
  } catch {
    return false;
  }
}

function readView(): View {
  if (!firebaseWebConfig().enabled) return 'hide';
  // No Notification API: an old browser, or an iPhone page not added to the
  // Home Screen. There is nothing to ask for.
  if (typeof Notification === 'undefined') return 'hide';
  if (Notification.permission !== 'default') return 'hide';
  return snoozed() ? 'hide' : 'show';
}

function readOnServer(): View {
  return 'hide';
}

export function PushBanner() {
  const view = useSyncExternalStore(subscribe, readView, readOnServer);
  const [working, setWorking] = useState(false);

  const enable = useCallback(async () => {
    setWorking(true);
    try {
      const { enablePushNotifications } = await import('@/features/communication/push');
      const result = await enablePushNotifications();
      switch (result.status) {
        case 'registered':
          toast.success('Notifications are on. Chat and school updates will reach this device.');
          break;
        case 'denied':
          toast.error('Notifications were blocked. Allow them in this site’s settings to turn them on.');
          break;
        case 'error':
          toast.error(result.message ?? 'Could not turn notifications on.');
          break;
        default:
          toast.error('This browser cannot receive notifications.');
      }
    } catch (error) {
      console.debug('[push-banner] could not enable:', error);
      toast.error('Could not turn notifications on.');
    } finally {
      setWorking(false);
      announce();
    }
  }, []);

  const snooze = useCallback(() => {
    try {
      window.localStorage.setItem(SNOOZE_KEY, String(Date.now() + SNOOZE_MS));
    } catch {
      // Private mode with storage off: it simply comes back on the next page.
    }
    announce();
  }, []);

  if (view !== 'show') return null;

  return (
    <div
      role="region"
      aria-label="Turn on notifications"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-primary-subtle px-4 py-3"
    >
      <Bell className="size-5 shrink-0 text-primary-strong" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-medium">Turn on notifications</span>
        <span className="text-muted-foreground">
          {' '}
          to get chat messages and school updates on this device, even when {BRAND_COMPANY} is
          closed.
        </span>
      </p>
      <div className="flex items-center gap-1">
        <Button size="sm" onClick={enable} disabled={working}>
          {working ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Bell className="size-4" aria-hidden />
          )}
          Turn on
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          onClick={snooze}
          disabled={working}
          aria-label="Not now"
        >
          <X className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
