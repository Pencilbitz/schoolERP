import { type NextRequest, NextResponse } from 'next/server';

import { updateSession } from '@/lib/supabase/middleware';

/*
  ── Why this is `proxy` and not `middleware` ───────────────────────────────
  Next 16 renamed the convention: the file is `proxy.ts`, the export is `proxy`,
  and `config.matcher` is unchanged. The functionality is identical — the new
  name describes what it does rather than where it sits.

  `src/lib/supabase/middleware.ts` keeps its name on purpose. That is an
  ordinary module this file imports, not the framework convention, and it is
  what `ci:routing` reads to check the order the session rules run in.
*/

/**
 * Refusing a request that another website made on a user's behalf.
 *
 * ── Why this is here ───────────────────────────────────────────────────────
 * Next.js checks the origin of every SERVER ACTION and refuses a forged one
 * with "Invalid Server Actions request". It makes no such check for route
 * handlers, and this application has around thirty of them under `/api` —
 * bulk imports, fee collection, attendance uploads, spreadsheet exports — every
 * one of which authenticates from the session cookie alone.
 *
 * A browser attaches that cookie to a cross-site request whether or not the
 * user meant to make one. Demonstrated during testing: a POST to
 * `/api/calendar/template` carrying `Origin: https://evil.example` and nothing
 * but a signed-in administrator's cookie answered **200 with the school's
 * spreadsheet**.
 *
 * ── Why CORS was not already protecting it ─────────────────────────────────
 * It protects the *reading*, not the *doing*. No route sets
 * `Access-Control-Allow-Origin`, so an attacker's script cannot read what came
 * back — but three content types (`text/plain`, `application/x-www-form-
 * urlencoded`, `multipart/form-data`) are "simple" and trigger no pre-flight at
 * all. The request is sent, the cookie goes with it, and the handler runs. For
 * an export that only wastes a query; for `/api/calendar/sheet`, which imports a
 * spreadsheet and takes `multipart/form-data` by its own admission, it means a
 * page on any website could have made a signed-in administrator import a file
 * into their school.
 *
 * ── The rule ───────────────────────────────────────────────────────────────
 * If an `Origin` header is present and it does not name this host, refuse.
 *
 * Absent is allowed on purpose, and is not a hole: browsers send `Origin` on
 * every cross-origin request, so "absent" means the caller is not a browser.
 * That is exactly the set of callers that must keep working — the biometric
 * terminals pushing punches to `/api/iclock`, the scheduled dispatch routes,
 * and the payment webhooks, none of which has an origin to send and all of
 * which carry a shared secret or a signature of their own.
 */
function forgedCrossSiteRequest(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;

  // Behind a proxy the public host is the forwarded one; `host` is whatever
  // terminated the connection. Either matching is enough.
  const hosts = [request.headers.get('x-forwarded-host'), request.headers.get('host')].filter(
    (value): value is string => Boolean(value),
  );

  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    // An `Origin` that is not a URL is not one this application sent.
    return true;
  }

  return !hosts.includes(originHost);
}

export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api/') && forgedCrossSiteRequest(request)) {
    return NextResponse.json(
      { error: 'This request did not come from this site.' },
      { status: 403 },
    );
  }

  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Everything except static assets and image optimisation output. Note the
     * auth cookie must be refreshed on document requests, so pages are included.
     *
     * `api/health/ping` is left out on purpose: it is the probe that times the
     * person's internet connection, and running the session check (with its
     * database call) in front of it would make a slow database look like a
     * slow internet. See the note in `app/api/health/ping/route.ts`.
     *
     * `models/` and the `.wasm`/`.tflite`/`.task` extensions are the face
     * models (0646). Without them every model fetch takes a session round
     * trip, and a signed-out one — the door kiosk — is answered with a
     * redirect to /login: an HTML page that then fails to load as a model
     * file, reported as "this browser cannot do a face check".
     */
    '/((?!_next/static|_next/image|favicon.ico|firebase-messaging-sw.js|api/health/ping|models/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|wasm|tflite|task)$).*)',
  ],
};
