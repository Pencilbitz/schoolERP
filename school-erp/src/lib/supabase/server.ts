import 'server-only';

import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

import { READ_ONLY_DB_HEADER, STAFF_READ_ONLY_MESSAGE } from '@/lib/auth/internal-staff';
import { mobileCallerToken } from '@/lib/auth/mobile-caller';
import { currentStaffMode } from '@/lib/auth/staff-mode';
import { publicEnv, serverEnv } from '@/lib/env';
import { resilientFetch } from '@/lib/supabase/resilient-fetch';
import type { Database } from '@/types/database';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function requestMethod(input: RequestInfo | URL, init?: RequestInit): string {
  return (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

/**
 * Storage and Auth-admin calls that change something. They do not pass through
 * PostgREST, so the read-only transaction cannot catch them; this does. Signing
 * a download URL and listing a folder are POSTs that change nothing, and stay
 * open.
 */
function isOutOfBandWrite(url: string, method: string): boolean {
  if (SAFE_METHODS.has(method)) return false;
  if (url.includes('/storage/v1/')) {
    return !url.includes('/storage/v1/object/sign/') && !url.includes('/storage/v1/object/list/');
  }
  return url.includes('/auth/v1/admin/');
}

/**
 * Every server-side request to Supabase, with the SchoolRadar team's read-only
 * rule applied (0707).
 *
 * For an employee standing in a school in READ mode, each request carries
 * `x-sr-read-only: 1`, which the database's pre-request hook turns into a
 * read-only transaction — the only way to say it on a service-role request,
 * which has no session of its own to look up. Storage and Auth-admin writes,
 * which never reach PostgREST, are refused here instead.
 *
 * Everybody else — and every script or worker with no request at all — gets
 * `resilientFetch` unchanged.
 */
const staffAwareFetch: typeof fetch = async (input, init) => {
  if ((await currentStaffMode()) !== 'read') return resilientFetch(input, init);

  if (isOutOfBandWrite(requestUrl(input), requestMethod(input, init))) {
    return new Response(
      JSON.stringify({ statusCode: '403', error: 'read_only', message: STAFF_READ_ONLY_MESSAGE }),
      { status: 403, headers: { 'content-type': 'application/json' } },
    );
  }

  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set(READ_ONLY_DB_HEADER, '1');
  return resilientFetch(input, { ...init, headers });
};

/**
 * Request-scoped Supabase client for server components, route handlers and
 * server actions. Runs as the signed-in user, so every query is subject to RLS.
 *
 * Inside a `/api/mobile` route that has proved the phone's bearer token
 * (`runAsMobileCaller`), the user is that token rather than the cookie jar —
 * which the phone does not have. Same RLS, same user; see mobile-caller.ts.
 */
export async function createClient() {
  const bearer = mobileCallerToken();
  if (bearer) {
    return createServerClient<Database>(
      publicEnv.NEXT_PUBLIC_SUPABASE_URL,
      publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      {
        global: { fetch: resilientFetch, headers: { Authorization: `Bearer ${bearer}` } },
        // Nothing to read and nowhere to write: the phone keeps its own
        // session and refreshes it itself.
        cookies: { getAll: () => [], setAll: () => {} },
        auth: { persistSession: false, autoRefreshToken: false },
      },
    );
  }

  const cookieStore = await cookies();

  return createServerClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      // One retry when the connection never opened — see resilient-fetch.
      global: { fetch: staffAwareFetch },
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            /**
             * Server components have read-only cookies, and the middleware has
             * already refreshed the session, so a refused write is normally
             * nothing.
             *
             * Normally. A refused write of an AUTH cookie is not nothing: it
             * means this client rotated the token — the auth server has already
             * retired the old refresh token — and the new pair had nowhere to
             * go. The browser is left holding a spent token and is signed out
             * up to an hour later, on a page that had nothing to do with it.
             *
             * That should not happen while the middleware is doing its job, so
             * it is said out loud rather than swallowed. If "logged out at
             * random" is ever reported again, this line in the server log is
             * the evidence — and its absence is evidence too.
             */
            const auth = cookiesToSet.filter((cookie) => cookie.name.includes('-auth-token'));
            if (auth.length > 0) {
              console.warn(
                `[auth] a rotated session could not be stored (${auth
                  .map((cookie) => cookie.name)
                  .join(', ')}) — cookies were read-only here. The browser is now holding a spent refresh token.`,
              );
            }
          }
        },
      },
    },
  );
}

/**
 * Service-role client. Bypasses RLS entirely — use only for operations the
 * tenant cannot perform on its own behalf (provisioning schools, minting auth
 * users) and always after verifying the caller yourself.
 */
export function createAdminClient() {
  const { SUPABASE_SERVICE_ROLE_KEY } = serverEnv();

  return createServerClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY,
    {
      global: { fetch: staffAwareFetch },
      cookies: { getAll: () => [], setAll: () => {} },
      auth: { persistSession: false, autoRefreshToken: false },
    },
  );
}
