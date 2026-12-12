import { NextResponse } from 'next/server';

import { resendPasswordResetCode } from '@/features/auth/password-reset-actions';
import { mobileResendSignInCode } from '@/lib/auth/mobile-auth';

/**
 * It did not arrive.
 *
 * The same row gets a new code and its attempt counter back to zero, so the
 * challenge id the app is already holding stays valid — which is what makes
 * "Resend" a button rather than a restart. The rate limit still counts the
 * send, on the destination, across both purposes.
 *
 * A challenge that matched no account resends nothing and says it did. That is
 * deliberate and lives in `resendAuthCode`: if resending failed only for
 * identifiers nobody holds, this route would answer the question the void
 * challenge exists to refuse.
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  }

  const input = body as { challengeId?: unknown; purpose?: unknown };

  if (typeof input.challengeId !== 'string' || input.challengeId.length === 0) {
    return NextResponse.json({ ok: false, message: 'Ask for a new code.' }, { status: 400 });
  }

  if (input.purpose !== 'sign_in' && input.purpose !== 'password_reset') {
    return NextResponse.json({ ok: false, message: 'Unknown purpose.' }, { status: 400 });
  }

  if (input.purpose === 'password_reset') {
    const result = await resendPasswordResetCode(input.challengeId);
    return NextResponse.json(result.ok ? { ok: true } : { ok: false, message: result.error });
  }

  const outcome = await mobileResendSignInCode(input.challengeId);
  return NextResponse.json(outcome.ok ? { ok: true } : { ok: false, message: outcome.message });
}
