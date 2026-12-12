import { NextResponse } from 'next/server';

import { verifyPasswordResetCode } from '@/features/auth/password-reset-actions';
import { mobileSignInWithCode } from '@/lib/auth/mobile-auth';

/**
 * Six digits, proved.
 *
 * ── Two purposes, two answers ─────────────────────────────────────────────
 * A `sign_in` code mints a session, and what goes back is exactly what
 * `../../sign-in` answers: the token pair, the account, and either the door
 * that was entered or the list to choose between. The app adopts it the same
 * way, through the same code path.
 *
 * A `password_reset` code buys a TICKET and nothing else — no session. That is
 * the whole design of 0491: handing out a session here would give a working
 * login to somebody who has proved a mailbox and not yet chosen a password, and
 * would leave that login standing if they wandered off at the next screen. The
 * ticket opens one door, once, at `../../password`.
 *
 * ── Why the purpose is checked rather than inferred ───────────────────────
 * A challenge is read under its purpose at every step (0493), so a reset code
 * posted here as `sign_in` finds no row and is refused as a wrong code. The
 * field is not a convenience — it is half of what keeps the two codes from
 * being interchangeable.
 */
export async function POST(request: Request) {
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: 'Send JSON.' }, { status: 400 });
  }

  const input = body as {
    challengeId?: unknown;
    code?: unknown;
    purpose?: unknown;
    deviceId?: unknown;
    deviceLabel?: unknown;
    platform?: unknown;
  };

  if (typeof input.challengeId !== 'string' || input.challengeId.length === 0) {
    return NextResponse.json({ ok: false, message: 'Ask for a new code.' }, { status: 400 });
  }

  if (typeof input.code !== 'string' || !/^\d{6}$/.test(input.code.trim())) {
    return NextResponse.json(
      { ok: false, message: 'Enter the 6-digit code.' },
      { status: 400 },
    );
  }

  if (input.purpose !== 'sign_in' && input.purpose !== 'password_reset') {
    return NextResponse.json({ ok: false, message: 'Unknown purpose.' }, { status: 400 });
  }

  if (input.purpose === 'password_reset') {
    const result = await verifyPasswordResetCode({
      challengeId: input.challengeId,
      code: input.code.trim(),
    });

    /*
      The minutes ride along because the window is topped up at verification
      (`resetTicketExpiryFrom`), so the password step can say how long it really
      has — the browser's step says the same sentence.
    */
    return NextResponse.json(
      result.ok
        ? { ok: true, ticket: result.data.ticket, expiresInMinutes: result.data.expiresInMinutes }
        : { ok: false, message: result.error },
    );
  }

  const result = await mobileSignInWithCode({
    challengeId: input.challengeId,
    code: input.code.trim(),
    deviceId: typeof input.deviceId === 'string' ? input.deviceId : null,
    deviceLabel: typeof input.deviceLabel === 'string' ? input.deviceLabel : null,
    platform: typeof input.platform === 'string' ? input.platform : null,
  });

  return NextResponse.json(result);
}
