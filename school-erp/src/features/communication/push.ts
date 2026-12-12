'use client';

import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getMessaging,
  getToken,
  isSupported,
  onMessage,
  type MessagePayload,
} from 'firebase/messaging';
import { toast } from 'sonner';

import { registerDeviceToken, sendTestPush } from '@/features/communication/actions';
import { firebaseWebConfig } from '@/lib/env';

let app: FirebaseApp | undefined;

/**
 * Firebase Cloud Messaging for the web client.
 *
 * Push is optional: with no Firebase config the whole module no-ops, so the ERP
 * runs perfectly well without it and notices still work.
 */
function getFirebaseApp(): FirebaseApp | null {
  const env = firebaseWebConfig();
  if (!env.enabled) return null;

  app ??= getApps()[0] ?? initializeApp(env.config);
  return app;
}

export interface PushSetupResult {
  status: 'registered' | 'denied' | 'unsupported' | 'not-configured' | 'error';
  message?: string;
}

/**
 * The worker's URL, carrying its Firebase config.
 *
 * ── Why the config travels in the URL ─────────────────────────────────────
 * The worker has to set Firebase up during its first run, at the top level,
 * every time the browser starts it. That includes when a push wakes it with no
 * tab open, which is exactly when a notification matters. It used to be handed
 * its config by `postMessage` from the page instead. The browser stops an idle
 * worker after about thirty seconds, and the restarted worker had nobody to send
 * it the config, so a push to a closed tab arrived and showed nothing.
 *
 * These are the public web-app values that are already in the page bundle, so
 * putting them in a URL exposes nothing new. A changed config is a changed URL,
 * which the browser treats as a worker update.
 */
type WebConfig = Record<string, string | undefined>;

function workerUrl(config: WebConfig): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(config)) {
    if (value) params.set(key, value);
  }
  return `/firebase-messaging-sw.js?${params.toString()}`;
}

/** The `data.purpose` of the push `sendTestPush` sends. */
const TEST_PURPOSE = 'push.test';

/** Raised on `window` when the test push reaches this page. */
export const PUSH_TEST_ARRIVED = 'schoolradar:push-test-arrived';

/**
 * A push that arrived while a tab of this site is visible.
 *
 * The SDK then shows no system notification. It hands the message to every
 * open tab of the site instead, this one included.
 *
 * Only the tab the reader is actually using shows it, as a toast. A tab that
 * is visible but not focused (the ERP on a second screen, or behind another
 * app) does nothing, because the service worker has already shown a system
 * notification for that case (see its `push` listener). Hidden tabs do nothing
 * either, so three open tabs do not toast the same line three times.
 *
 * Also skipped: a chat message on a chat page. The thread or the conversation
 * list on screen already shows it arriving.
 *
 * The test push is not toasted. It only tells the panel that sent it that it
 * arrived.
 */
function showInPage(payload: MessagePayload): void {
  if (payload.data?.purpose === TEST_PURPOSE) {
    window.dispatchEvent(new Event(PUSH_TEST_ARRIVED));
    return;
  }

  if (document.visibilityState !== 'visible' || !document.hasFocus()) return;

  const { title, body } = payload.notification ?? {};
  if (!title) return;
  if (payload.data?.purpose === 'chat.message' && /\/chat(\/|$)/.test(window.location.pathname)) {
    return;
  }
  toast(title, { description: body });
}

/** Register (or update) the push worker and wait until it is the active one. */
async function registerWorker(config: WebConfig): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register(workerUrl(config));
  /*
   * `register` with an unchanged URL hands back the existing registration
   * WITHOUT checking for a newer worker; that is the spec, not a Chrome quirk.
   * The browser's own check runs on full page loads, but not on a hard reload
   * (it bypasses the worker) or on in-app navigation. So a reader could keep
   * an old worker for a day after a deploy, and a push showed no popup. Asking
   * here makes every visit pick up the deployed worker. The worker calls
   * `skipWaiting`, so a new one takes over as soon as it installs.
   *
   * Best effort: offline, or a worker file that failed to fetch, must not stop
   * the registration that is already there from working.
   */
  await registration.update().catch(() => undefined);
  // `getToken` subscribes through the ACTIVE worker. A worker installing for the
  // first time has none yet, so wait for it to take over.
  await navigator.serviceWorker.ready;
  return registration;
}

type EnabledConfig = Extract<ReturnType<typeof firebaseWebConfig>, { enabled: true }>;

/**
 * Register this browser with Firebase and store its token against the signed-in
 * profile. Permission must already be granted.
 *
 * Returns the token. Throws with the browser's, Firebase's or the server's own
 * reason, so each caller decides how loudly to say it.
 *
 * `getToken` is SLOW the first time — measured at well over 12 seconds on a
 * fresh browser profile, because it mints a Firebase installation and registers
 * the push subscription with FCM before it answers. It is not hung; nothing
 * should race it or time it out.
 */
async function registerThisBrowser(firebase: FirebaseApp, env: EnabledConfig): Promise<string> {
  // The service worker receives messages while the tab is closed. Registering
  // it on every visit is also what moves a browser still running an older
  // worker onto the current one.
  const registration = await registerWorker(env.config);

  const messaging = getMessaging(firebase);
  const token = await getToken(messaging, {
    vapidKey: env.vapidKey,
    serviceWorkerRegistration: registration,
  });
  if (!token) throw new Error('Firebase issued no registration token.');

  // Idempotent by design: `registerDeviceToken` upserts on the token, so a
  // sign-in a day refreshes `last_seen` rather than growing the table.
  const result = await registerDeviceToken(token, 'web');
  if (!result.ok) throw new Error(result.error);

  // Foreground messages do not raise a system notification themselves.
  onMessage(messaging, showInPage);

  return token;
}

/**
 * Ask for notification permission, obtain an FCM token and store it against the
 * signed-in profile so campaigns can target this device.
 */
export async function enablePushNotifications(): Promise<PushSetupResult> {
  const env = firebaseWebConfig();
  if (!env.enabled) return { status: 'not-configured' };

  if (!(await isSupported().catch(() => false))) {
    return { status: 'unsupported' };
  }

  const firebase = getFirebaseApp();
  if (!firebase) return { status: 'not-configured' };

  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return { status: 'denied' };

    await registerThisBrowser(firebase, env);
    return { status: 'registered' };
  } catch (error) {
    return {
      status: 'error',
      message: error instanceof Error ? error.message : 'Could not enable notifications.',
    };
  }
}

/** How a test from the opt-in panel went, before waiting for it to arrive. */
export type PushTestStart =
  | { status: 'sent' }
  | { status: 'not-configured' | 'unsupported' | 'not-allowed' }
  | {
      status: 'failed';
      /** `register`: this browser could not register. `send`: Firebase or the server refused. */
      stage: 'register' | 'send';
      message: string;
      code?: string | null;
    };

/**
 * Register this browser afresh and send it a test notification.
 *
 * Never prompts: the panel offers this only once permission is granted. When
 * it returns `sent`, Firebase has accepted the push. Whether it reaches this
 * browser is reported separately, by `PUSH_TEST_ARRIVED` on `window`.
 */
export async function testThisBrowser(): Promise<PushTestStart> {
  const env = firebaseWebConfig();
  if (!env.enabled) return { status: 'not-configured' };

  if (typeof Notification === 'undefined' || !(await isSupported().catch(() => false))) {
    return { status: 'unsupported' };
  }
  if (Notification.permission !== 'granted') return { status: 'not-allowed' };

  const firebase = getFirebaseApp();
  if (!firebase) return { status: 'not-configured' };

  let token: string;
  try {
    token = await registerThisBrowser(firebase, env);
  } catch (error) {
    return {
      status: 'failed',
      stage: 'register',
      message: error instanceof Error ? error.message : String(error),
    };
  }

  const result = await sendTestPush(token);
  if (!result.ok) return { status: 'failed', stage: 'send', message: result.error };
  if (!result.data.accepted) {
    return {
      status: 'failed',
      stage: 'send',
      message: result.data.error ?? 'Firebase refused the notification.',
      code: result.data.code,
    };
  }
  return { status: 'sent' };
}

/**
 * Register this browser for push WITHOUT ever prompting.
 *
 * ── The gap this closes ───────────────────────────────────────────────────
 * `enablePushNotifications` above is a button: somebody had to find
 * Settings → Profile and press it. Everything after the browser's one-time
 * grant was therefore manual, and three things followed from that.
 *
 *   A browser that had ALREADY allowed notifications registered nothing until
 *   somebody pressed the button again, so permission granted on Monday
 *   delivered no push on Tuesday.
 *
 *   FCM tokens rotate. A registration made once and never refreshed becomes a
 *   dead token, and the sender learns that only by being refused — which is
 *   the `UNREGISTERED` path that then deletes it. Silence, and no way back
 *   except the button.
 *
 *   A second device — the laptop at home, the phone — is a second browser and
 *   a second token, and nothing prompted for it.
 *
 * So this runs on sign-in instead. It asks for NOTHING: if the permission is
 * anything other than already-granted it returns immediately, which is the
 * whole point — the browser's prompt is the user's decision to make once, and
 * a page that fires it uninvited is both rude and, in Chrome, penalised.
 *
 * Granted once, anywhere, and from then on every sign-in on every device
 * re-registers and refreshes the token by itself.
 */
export async function syncPushRegistration(): Promise<'registered' | 'not-granted' | 'unavailable'> {
  const env = firebaseWebConfig();
  if (!env.enabled) return 'unavailable';

  // The single most important line here: no prompt, ever.
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return 'not-granted';
  }

  if (!(await isSupported().catch(() => false))) return 'unavailable';

  const firebase = getFirebaseApp();
  if (!firebase) return 'unavailable';

  try {
    await registerThisBrowser(firebase, env);
    return 'registered';
  } catch (error) {
    /*
     * Silent to the READER, not to the developer.
     *
     * This is housekeeping nobody asked for, so a toast about it would be a
     * notification about notifications — that part was right. But the catch
     * swallowed the reason entirely, and the reason mattered: web push was
     * broken for the whole life of the product and this is the line that hid
     * it. Every failure here looked exactly like a browser that had never been
     * granted permission.
     *
     * `console.debug`, so it is in the place a developer looks and nowhere a
     * parent will ever see.
     */
    console.debug('[push] registration failed:', error);
    return 'unavailable';
  }
}

export function isPushConfigured(): boolean {
  return firebaseWebConfig().enabled;
}
