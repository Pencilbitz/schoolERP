import { NextResponse } from 'next/server';

import { startPasswordReset } from '@/features/auth/password-reset-actions';
import { mobileRequestSignInCode } from '@/lib/auth/mobile-auth';

/**
 * "Send me a code" — for signing in, or for recovering a password.
 *
 * ── Why one route for both purposes ───────────────────────────────────────
 * Because to the phone they are the same request: an identifier goes up and a
 * masked email address comes back. What differs is only what a proved code will
 * then BUY, and that is decided at `../verify`, which takes the same purpose
 * and answers two different shapes.
 *
 * The two are still separate challenges in the database (0493), counted against
 * one rate limit on the destination and never interchangeable — a code sent
 * under "your password reset code" cannot be walked into a sign-in. That
 * separation is in `@/lib/auth/auth-challenge`, not here.
 *
 * ── Why a reset goes through the server action ────────────────────────────
 * `startPasswordReset` is what the browser's `/forgot-password` calls, and it
 * carries one case this route must not reimplement: an account that belongs to
 * no school has no school to send a code from, so it falls back to Supabase's
 * own mailer and a recovery LINK. That answer comes back as
 * `channel: 'link'` with no challenge id, and the app says "check your inbox"
 * rather than asking for six digits.
 *
 * ── Why it answers 200 to a refusal ───────────────────────────────────────
 * Same rule as `../../sign-in`: phones sit behind captive portals that rewrite
 * non-2xx bodies into their own HTML, so the app reads `ok` from the body. 4xx
 * is kept for a request that was malformed.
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
    purpose?: unknown;
    schoolId?: unknown;
    offerSchools?: unknown;
  };

  if (typeof input.identifier !== 'string' || input.identifier.trim().length === 0) {
    return NextResponse.json(
      { ok: false, message: 'Enter your mobile number, email or username.' },
      { status: 400 },
    );
  }

  if (input.purpose !== 'sign_in' && input.purpose !== 'password_reset') {
    return NextResponse.json({ ok: false, message: 'Unknown purpose.' }, { status: 400 });
  }

  if (input.purpose === 'password_reset') {
    const result = await startPasswordReset({ identifier: input.identifier });

    if (!result.ok) return NextResponse.json({ ok: false, message: result.error });

    return NextResponse.json({
      ok: true,
      challengeId: result.data.challengeId,
      channel: result.data.channel,
      hint: result.data.hint,
      expiresInMinutes: result.data.expiresInMinutes,
    });
  }

  const outcome = await mobileRequestSignInCode({
    identifier: input.identifier,
    schoolId: typeof input.schoolId === 'string' && input.schoolId ? input.schoolId : null,
    offerSchools: input.offerSchools === true,
  });

  if (!outcome.ok) return NextResponse.json({ ok: false, message: outcome.message });

  // Linked to several schools: the app lists them and asks again with one.
  if ('chooseSchool' in outcome) {
    return NextResponse.json({ ok: true, chooseSchool: outcome.chooseSchool });
  }

  return NextResponse.json({
    ok: true,
    challengeId: outcome.challenge.challengeId,
    channel: outcome.challenge.channel,
    hint: outcome.challenge.hint,
    expiresInMinutes: outcome.challenge.expiresInMinutes,
  });
}
