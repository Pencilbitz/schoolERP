'use client';

import { createBrowserClient } from '@supabase/ssr';

import { partitionAuthCookieWrites } from '@/lib/auth/auth-cookies';
import { publicEnv } from '@/lib/env';
import type { Database } from '@/types/database';

let browserClient: ReturnType<typeof createBrowserClient<Database>> | undefined;

/**
 * Reads `document.cookie` exactly as `@supabase/ssr` does by default — every
 * cookie, values percent-decoded. `getAll` is handed the storage keys it is
 * looking for as a hint; the default implementation ignores them too, and the
 * chunk assembly above it does the selecting.
 */
function readDocumentCookies(): { name: string; value: string }[] {
  if (typeof document === 'undefined') return [];

  return document.cookie
    .split(';')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq < 0) return null;
      const name = pair.slice(0, eq).trim();
      if (!name) return null;
      try {
        return { name, value: decodeURIComponent(pair.slice(eq + 1).trim()) };
      } catch {
        // A cookie this application did not write, holding a stray `%`.
        return { name, value: pair.slice(eq + 1).trim() };
      }
    })
    .filter((cookie): cookie is { name: string; value: string } => cookie !== null);
}

/** `Set-Cookie` serialisation for the handful of attributes ssr actually sets. */
function serializeCookie(
  name: string,
  value: string,
  options: { path?: string; domain?: string; maxAge?: number; sameSite?: unknown; secure?: boolean },
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? '/'}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  if (typeof options.maxAge === 'number') {
    parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
    // Safari still evicts a Max-Age-only cookie on some restore paths, and a
    // session that survives a refresh but not a reboot is exactly the "it
    // logged me out overnight" this is trying to stop.
    parts.push(`Expires=${new Date(Date.now() + options.maxAge * 1000).toUTCString()}`);
  }
  if (typeof options.sameSite === 'string') parts.push(`SameSite=${options.sameSite}`);
  if (options.secure) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Browser Supabase client. Memoised so every component shares one auth session
 * and one realtime socket.
 *
 * ── Why it does not use the default cookie methods ─────────────────────────
 * The tab refreshes the token too, on its own timer, and when that refresh is
 * refused auth-js tears the stored session down — which reaches
 * `document.cookie` as a deletion and takes the session away from the SERVER
 * as well, on the next navigation. The middleware was taught not to make that
 * claim on a refusal it cannot vouch for; the browser was never brought along,
 * so the same wipe simply happened here instead and looked identical from the
 * user's seat.
 *
 * Every sign-out in this application is a server action — `signOut`,
 * `signOutEverywhere`, `signOutApplicant`, and the deactivated-account path in
 * the middleware — so a full teardown initiated in the browser is never a
 * deliberate one, and is always held. Nothing is kept alive that the auth
 * server would honour: a genuinely dead cookie is answered authoritatively on
 * the next request and cleared there, by the code that got the answer.
 */
export function createClient() {
  browserClient ??= createBrowserClient<Database>(
    publicEnv.NEXT_PUBLIC_SUPABASE_URL,
    publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll: readDocumentCookies,
        setAll(cookiesToSet) {
          // `signingOut` is deliberately never true here — see the header.
          const { writes, suppressed } = partitionAuthCookieWrites(cookiesToSet);

          for (const { name, value, options } of writes) {
            document.cookie = serializeCookie(name, value, options ?? {});
          }

          if (suppressed.length > 0) {
            console.warn(
              `[auth] the browser tried to clear its own session (${suppressed
                .map((cookie) => cookie.name)
                .join(', ')}) after a refresh it could not complete — held. If this session really is over, the next request is told so by the auth server and the cookie is cleared there.`,
            );
          }
        },
      },
    },
  );
  return browserClient;
}
