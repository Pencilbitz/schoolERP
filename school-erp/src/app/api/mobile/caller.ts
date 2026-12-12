import { NextResponse } from 'next/server';

import { isRedirectError } from '@/lib/actions/result';
import { runAsMobileCaller } from '@/lib/auth/mobile-caller';
import { createAdminClient } from '@/lib/supabase/server';

import { bearerToken } from './auth/bearer';

/**
 * The frame every record route under `/api/mobile` runs in.
 *
 * 1. The bearer token is proved with the auth server (`admin.auth.getUser`),
 *    the same test its neighbours apply — a token that has been revoked or
 *    belongs to a deleted account stops here, not an hour later.
 * 2. `work` then runs inside `runAsMobileCaller`, where the web's own session
 *    helpers and server actions answer as that user. See mobile-caller.ts.
 * 3. A refusal comes back 200 with `ok: false` and a sentence — the convention
 *    every `/api/mobile` route follows, because captive portals rewrite non-2xx
 *    bodies into their own HTML. A `requirePage` that would have redirected a
 *    browser to the dashboard becomes "You are not allowed to …" here, since
 *    there is no page for a phone to be sent to.
 *
 * 401 is kept for a missing or dead token, which the app reads as "sign in
 * again"; 400 for a body this app should never send.
 */
export async function asMobileCaller(
  request: Request,
  denied: string,
  work: () => Promise<Record<string, unknown>>,
): Promise<NextResponse> {
  const token = bearerToken(request);
  if (!token) {
    return NextResponse.json({ ok: false, reason: 'expired', message: 'Sign in again.' }, { status: 401 });
  }

  const { data: claimed, error } = await createAdminClient().auth.getUser(token);
  if (error || !claimed.user) {
    return NextResponse.json(
      { ok: false, reason: 'expired', message: 'Your session has expired.' },
      { status: 401 },
    );
  }

  try {
    const body = await runAsMobileCaller(token, work);
    return NextResponse.json(body);
  } catch (caught) {
    if (isRedirectError(caught)) {
      return NextResponse.json({ ok: false, message: denied });
    }
    console.error('[mobile-record] threw:', caught);
    return NextResponse.json({
      ok: false,
      message: caught instanceof Error && caught.message ? caught.message : 'Something went wrong. Please try again.',
    });
  }
}

/** The JSON body, or null when it is not an object. */
export async function jsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const raw = await request.json();
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A uuid from the body, or null. */
export function uuidOf(body: Record<string, unknown>, key: string): string | null {
  const value = body[key];
  return typeof value === 'string' && UUID.test(value) ? value : null;
}
