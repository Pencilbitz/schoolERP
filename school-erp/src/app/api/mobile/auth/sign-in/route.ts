import { NextResponse } from 'next/server';

import { mobileSignIn } from '@/lib/auth/mobile-auth';

/**
 * The phone app's front door.
 *
 * ── Why a route and not the server action ──────────────────────────────────
 * `signIn` in `features/auth/actions` is a server action: its wire format is
 * Next's own, it answers with a cookie, and it revalidates a router the app does
 * not have. None of that survives leaving the browser. This is the same chain
 * with the three browser-shaped parts removed — see `@/lib/auth/mobile-auth`,
 * which holds all of the thinking and is shared with nothing else yet.
 *
 * ── What goes back ────────────────────────────────────────────────────────
 * The Supabase access and refresh tokens, the account, and either the door that
 * was entered or the list to choose between. The app stores the pair in the
 * platform keychain and hands them to `supabase_flutter`; from then on it is an
 * ordinary Supabase client reading its tenant under RLS.
 *
 * ── Why it answers 200 to a refusal ───────────────────────────────────────
 * "Wrong password" is an ANSWER, not a transport failure, and phones are behind
 * captive portals and proxies that rewrite non-2xx bodies into their own. The
 * app therefore reads `ok` from the body and never from the status code; 4xx is
 * kept for a request that was malformed and 5xx for this server falling over.
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  }

  const input = body as {
    identifier?: unknown;
    password?: unknown;
    deviceId?: unknown;
    deviceLabel?: unknown;
    platform?: unknown;
    schoolCode?: unknown;
  };

  if (typeof input.identifier !== 'string' || typeof input.password !== 'string') {
    return NextResponse.json(
      { ok: false, message: 'Enter your username and password.' },
      { status: 400 },
    );
  }

  const result = await mobileSignIn({
    identifier: input.identifier,
    password: input.password,
    deviceId: typeof input.deviceId === 'string' ? input.deviceId : null,
    deviceLabel: typeof input.deviceLabel === 'string' ? input.deviceLabel : null,
    platform: typeof input.platform === 'string' ? input.platform : null,
    schoolCode: typeof input.schoolCode === 'string' ? input.schoolCode : null,
  });

  return NextResponse.json(result);
}
