'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Bell, Check, Loader2, MapPin, ShieldAlert } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { BRAND_COMPANY } from '@/lib/brand';
import { firebaseWebConfig } from '@/lib/env';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

/**
 * After every sign-in, ask for notifications and location until both are
 * allowed.
 *
 * ── What the school decided, 2026-12-03 ──────────────────────────────────
 * Staff, parents and students are all asked. The popup returns on each new
 * sign-in while anything is still missing, and "Later" puts it away until the
 * next one. Nobody is locked out: a browser that blocked a permission cannot be
 * asked again by any site, and iPhone Safari has no web notifications at all,
 * so a hard gate would have stranded exactly those people.
 *
 * ── Why a button, and never the browser's prompt on page load ──────────────
 * Firefox and Safari only show the permission question in answer to a click,
 * and Chrome hides questions a page fires unprompted (the "quieter" bell) and
 * starts treating the site as abusive. So this opens OUR dialog, and the
 * browser's own questions follow from the Allow button.
 *
 * ── "Every sign-in" ───────────────────────────────────────────────────────
 * "Later" stores the signed-in user's id and their `last_sign_in_at`. That
 * changes on a real sign-in and not on a token refresh, so the popup stays put
 * away across reloads, tabs and the three shells, and comes back the next time
 * somebody signs in.
 *
 * ── Location ─────────────────────────────────────────────────────────────
 * Asked because the school wants it granted up front. Nothing reads a position
 * yet, so the one taken to trigger the question is thrown away. It is never
 * stored or sent anywhere.
 */

const DISMISSED_KEY = 'schooldemo.permission-ask.dismissed';

/** A permission as this popup cares about it. */
type Ask = 'granted' | 'ask' | 'blocked' | 'unsupported';

function notificationState(): Ask {
  // No Firebase config means nothing can be delivered; asking would be a lie.
  if (!firebaseWebConfig().enabled) return 'unsupported';
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'blocked';
  return 'ask';
}

async function locationState(): Promise<Ask> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return 'unsupported';
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    if (status.state === 'granted') return 'granted';
    if (status.state === 'denied') return 'blocked';
    return 'ask';
  } catch {
    // No Permissions API: the only way to find out is to ask.
    return 'ask';
  }
}

/** Who is signed in, and since when. Null when there is no session to key on. */
async function signInKey(): Promise<string | null> {
  try {
    const { data } = await createClient().auth.getSession();
    const user = data.session?.user;
    if (!user) return null;
    return `${user.id}:${user.last_sign_in_at ?? 'unknown'}`;
  } catch {
    return null;
  }
}

/** Trigger the browser's location question. The position itself is discarded. */
function askLocation(): Promise<void> {
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve(),
      () => resolve(),
      { maximumAge: Infinity, timeout: 20_000 },
    );
  });
}

export function PermissionAsk() {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<Ask>('unsupported');
  const [location, setLocation] = useState<Ask>('unsupported');
  const [key, setKey] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      const notify = notificationState();
      const locate = await locationState();
      const missing = [notify, locate].some((state) => state === 'ask' || state === 'blocked');
      if (!missing) return;

      const signedIn = await signInKey();
      if (!signedIn || cancelled) return;
      if (window.localStorage.getItem(DISMISSED_KEY) === signedIn) return;

      setNotifications(notify);
      setLocation(locate);
      setKey(signedIn);
      setOpen(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const later = useCallback(() => {
    if (key) window.localStorage.setItem(DISMISSED_KEY, key);
    setOpen(false);
  }, [key]);

  const allow = useCallback(async () => {
    setWorking(true);

    if (notificationState() === 'ask') {
      // Loaded here, on the click, so the Firebase SDK is not downloaded by
      // every page for a popup most people see once.
      const { enablePushNotifications } = await import('@/features/communication/push');
      const result = await enablePushNotifications();
      if (result.status === 'error') {
        console.debug('[permission-ask] push registration failed:', result.message);
      }
    }
    const notify = notificationState();
    setNotifications(notify);

    if ((await locationState()) === 'ask') await askLocation();
    const locate = await locationState();
    setLocation(locate);

    setWorking(false);

    const settled = [notify, locate].every((state) => state === 'granted' || state === 'unsupported');
    if (settled) {
      toast.success('All set. You will get school updates on this device.');
      setOpen(false);
    }
  }, []);

  const canAsk = notifications === 'ask' || location === 'ask';

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : later())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader icon={Bell}>
          <DialogTitle>Allow notifications and location</DialogTitle>
          <DialogDescription>
            So school updates reach this device, even when {BRAND_COMPANY} is closed.
          </DialogDescription>
        </DialogHeader>

        <ul className="space-y-2">
          {notifications !== 'unsupported' && (
            <PermissionRow icon={Bell} label="Notifications" state={notifications} />
          )}
          {location !== 'unsupported' && (
            <PermissionRow icon={MapPin} label="Location" state={location} />
          )}
        </ul>

        {canAsk && (
          <p className="text-xs text-muted-foreground">
            Press Allow, then choose <span className="font-medium text-foreground">Allow</span> on
            each question your browser asks.
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={later} disabled={working}>
            Later
          </Button>
          {canAsk && (
            <Button onClick={allow} disabled={working}>
              {working ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Check className="size-4" aria-hidden />
              )}
              Allow
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PermissionRow({
  icon: Icon,
  label,
  state,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  state: Ask;
}) {
  return (
    <li className="flex items-start gap-3 rounded-xl border border-border p-3">
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-lg',
          state === 'granted'
            ? 'bg-success-subtle text-success-strong'
            : state === 'blocked'
              ? 'bg-warning-subtle text-warning-strong'
              : 'bg-primary-subtle text-primary-strong',
        )}
      >
        {state === 'granted' ? (
          <Check className="size-4" aria-hidden />
        ) : state === 'blocked' ? (
          <ShieldAlert className="size-4" aria-hidden />
        ) : (
          <Icon className="size-4" aria-hidden />
        )}
      </span>
      <span className="min-w-0 space-y-0.5">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">
          {state === 'granted'
            ? 'Allowed.'
            : state === 'blocked'
              ? `Blocked in this browser. Click the icon at the left of the address bar, set ${label} to Allow, then reload the page.`
              : 'Not allowed yet.'}
        </span>
      </span>
    </li>
  );
}
