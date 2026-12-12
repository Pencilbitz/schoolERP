import { NextResponse } from 'next/server';

import { verifyActivationCode } from '@/features/auth/password-reset-actions';

/**
 * A new login, finished on the phone: the OTP the school sent, spent on the
 * first password. The app's half of the browser's `/activate`.
 *
 * ── Why this is not `code/verify` ─────────────────────────────────────────
 * That route proves a challenge the app OPENED, so it is posted a challenge id.
 * Somebody activating never asked for anything: the school created their login
 * and the code arrived by SMS or email on its own. What they hold is six digits
 * and whatever they sign in with, so the challenge is found by the identifier
 * instead — `claimAuthChallengeForIdentifier`, behind `verifyActivationCode`,
 * the same action the browser calls.
 *
 * ── What comes back ───────────────────────────────────────────────────────
 * A ticket and the challenge id, and nothing that signs anybody in. From here
 * it is the forgotten-password ending: the app shows the password step and
 * spends the ticket at `../password`. The id comes back because that step
 * needs it and the person never had it.
 *
 * ── Kept for app builds already installed ─────────────────────────────────
 * Since 2026-12-05 the app has no separate activation step: a new login signs
 * in on the ordinary one-time-code screen with the school's OTP and is held on
 * "Set your password" — see `reuseSchoolCode` in `openAuthChallenge`. Phones
 * still running the earlier build post here, so the route stays.
 *
 * ── Why it answers 200 to a refusal ───────────────────────────────────────
 * Same rule as `../sign-in`: phones sit behind captive portals that rewrite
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

  const input = body as { identifier?: unknown; code?: unknown };

  if (typeof input.identifier !== 'string' || input.identifier.trim().length === 0) {
    return NextResponse.json(
      { ok: false, message: 'Enter your username, mobile number or email.' },
      { status: 400 },
    );
  }

  if (typeof input.code !== 'string' || !/^\d{6}$/.test(input.code.trim())) {
    return NextResponse.json({ ok: false, message: 'Enter the 6-digit OTP.' }, { status: 400 });
  }

  const result = await verifyActivationCode({
    identifier: input.identifier,
    code: input.code.trim(),
  });

  if (!result.ok) {
    // A field error is still a sentence — the phone has one banner, not a
    // field to paint it beside. See `../password` for the same flattening.
    const field = Object.values(result.fieldErrors ?? {})
      .flat()
      .filter((message) => typeof message === 'string' && message.length > 0);

    return NextResponse.json({ ok: false, message: field[0] ?? result.error });
  }

  return NextResponse.json({
    ok: true,
    challengeId: result.data.challengeId,
    ticket: result.data.ticket,
    expiresInMinutes: result.data.expiresInMinutes,
  });
}
