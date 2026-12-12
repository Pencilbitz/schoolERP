/* global importScripts, firebase */
/**
 * Firebase Cloud Messaging service worker.
 *
 * Shows notifications while no tab of this site is visible, including when
 * every tab is closed, and while a tab is visible but not the one in use.
 *
 * ── Where the config comes from, and why it moved ───────────────────────────
 * The page registers this file as `/firebase-messaging-sw.js?apiKey=…&appId=…`
 * (see `workerUrl` in src/features/communication/push.ts), and the worker reads
 * its config off its own URL at start-up. No key is written into this file, and
 * none needs to be: these are the public web-app values the page already ships.
 *
 * It used to wait for a `FIREBASE_CONFIG` message from an open page and only
 * then call `firebase.messaging()`. That only works while a page is open to send
 * the message. The browser stops an idle worker after about thirty seconds and
 * starts it again when a push arrives. On that restart no page is there to send
 * anything, so Firebase was never set up and the push was dropped. Browsers
 * also only honour `push` listeners added during the worker's first run, and
 * the SDK adds its listener inside `firebase.messaging()`, so it has to be
 * called at the top level.
 */
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js');

const params = new URL(self.location.href).searchParams;
const config = {
  apiKey: params.get('apiKey'),
  authDomain: params.get('authDomain'),
  projectId: params.get('projectId'),
  storageBucket: params.get('storageBucket'),
  messagingSenderId: params.get('messagingSenderId'),
  appId: params.get('appId'),
};

/**
 * Take over from an older copy of this worker straight away.
 *
 * Without this, a browser that installed the old message-driven worker keeps
 * running it until every tab of the site is closed, so the fix would not
 * reach anyone who leaves the ERP open all day.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/**
 * Where a tapped notification goes.
 *
 * Registered BEFORE `firebase.messaging()` below, so it runs ahead of the SDK's
 * own click handler and stops it. The SDK's handler only follows
 * `webpush.fcm_options.link`, which the server no longer sends (it must be an
 * absolute HTTPS URL, and our links are paths). Ours reads `data.link`.
 *
 * A notification the SDK displayed carries the message under `data.FCM_MSG`;
 * one this worker displayed itself carries the data map directly. Both are
 * read.
 *
 * An open tab on this site is focused and navigated rather than opening a
 * second one: a school leaves the ERP open all day.
 *
 * `data.link` is a path this application generated, but it is still checked
 * for a single leading slash before use. That refuses `//evil.example` (a
 * protocol-relative URL, which `startsWith('/')` alone would let through) and
 * anything absolute.
 */
function safePath(link) {
  return typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : '/';
}

function linkOf(notification) {
  const data = notification.data ?? {};
  return data.FCM_MSG?.data?.link ?? data.link;
}

self.addEventListener('notificationclick', (event) => {
  event.stopImmediatePropagation();
  event.notification.close();

  const path = safePath(linkOf(event.notification));

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of clientList) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        // `navigate` is not implemented everywhere; a focused tab on the wrong
        // page still beats a new window, so a failure here is not fatal.
        if ('navigate' in client) await client.navigate(path).catch(() => {});
        return;
      }

      await self.clients.openWindow(path);
    })(),
  );
});

/**
 * A popup for the case the SDK leaves to the page.
 *
 * The SDK shows a system notification only when NO tab of this site is
 * visible. If any tab is visible it hands the message to the page and shows
 * nothing. "Visible" includes the ERP open on a second screen, or beside
 * another app the reader is working in, so a school that keeps the ERP open
 * all day got a toast inside a window nobody was looking at, and no popup.
 *
 * So this listener, which runs alongside the SDK's own, shows the popup when a
 * tab is visible but none is focused. When one is focused, the page shows a
 * toast instead (`showInPage` in src/features/communication/push.ts). When none
 * is visible, the SDK shows it. The three cases do not overlap, so nothing is
 * shown twice.
 *
 * The test from the opt-in panel always pops up, because its whole point is
 * to show the reader a real system notification while they are on that page.
 */
self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data ? event.data.json() : null;
  } catch {
    return;
  }
  const title = payload?.notification?.title;
  if (!title) return;

  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });
      // The same test the SDK makes, extension pages excluded for the same reason.
      const visible = clientList.filter(
        (client) =>
          client.visibilityState === 'visible' && !client.url.startsWith('chrome-extension://'),
      );
      if (visible.length === 0) return;

      const isTest = payload.data?.purpose === 'push.test';
      if (!isTest && visible.some((client) => client.focused)) return;

      await self.registration.showNotification(title, {
        body: payload.notification.body,
        icon: '/icon-192.png',
        // Two pushes of the same message replace each other rather than stack.
        tag: payload.fcmMessageId,
        data: payload.data ?? {},
      });
    })(),
  );
});

if (config.apiKey && config.projectId && config.messagingSenderId && config.appId) {
  firebase.initializeApp(config);
  const messaging = firebase.messaging();

  /**
   * Only for data-only messages.
   *
   * When a push carries a `notification` block (every push the server sends
   * does), the SDK displays it itself before calling this handler. Showing it
   * here as well put two copies of the same notice on the screen.
   */
  messaging.onBackgroundMessage((payload) => {
    if (payload.notification) return undefined;
    const title = payload.data?.title;
    if (!title) return undefined;
    return self.registration.showNotification(title, {
      body: payload.data?.body,
      // The size platforms draw a notification icon at; generated by
      // scripts/icons/generate-brand-icons.mjs.
      icon: '/icon-192.png',
      data: payload.data,
    });
  });
}
