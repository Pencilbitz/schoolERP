import { NextResponse } from 'next/server';

import { mobileSessionState } from '@/lib/auth/mobile-auth';

import { bearerToken } from '../bearer';

/**
 * Who this token is, on a cold start.
 *
 * The app keeps its refresh token in the platform keychain, so the ordinary
 * second launch has a session before it has a screen. What it does NOT have is
 * the part that never went into the token: the person's name, their doors, and
 * which of those doors this session last walked through. This answers all three
 * in one round trip, so the app opens on the right home screen rather than on a
 * spinner or, worse, on the sign-in form it already got past.
 */
export async function GET(request: Request) {
  const token = bearerToken(request);
  if (!token) {
    /*
      No Authorization header at all is a malformed REQUEST, which is what 4xx
      is reserved for here — every refusal ABOUT a credential comes back 200
      with `ok: false`, because captive portals rewrite non-2xx bodies into
      their own HTML. `reason` is carried even on this one so the app has a
      single field to branch on: `expired` means sign in again, `deactivated`
      means throw the stored session away. See `MobileRefusal`.
    */
    return NextResponse.json(
      { ok: false, reason: 'expired', message: 'Sign in again.' },
      { status: 401 },
    );
  }

  return NextResponse.json(await mobileSessionState(token));
}
