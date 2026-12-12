import { NextResponse } from 'next/server';

import { completePasswordReset } from '@/features/auth/password-reset-actions';

/**
 * The new password, spent against the ticket the verify step handed back.
 *
 * Nothing here trusts the request: the ticket is compared against a peppered
 * hash bound to that one challenge row, and the row must be verified, unspent
 * and unexpired. See `completePasswordReset` — the ticket is consumed BEFORE
 * the password is written, which is the ordering that cannot be turned into two
 * password writes from one proved code.
 *
 * ── Why no session comes back ─────────────────────────────────────────────
 * A reset is not a sign-in. The app sends the person back to the sign-in screen
 * with the password they just chose, which is also the only proof it is the one
 * they meant. Same ending as the web screen, for the same reason.
 *
 * ── Why the message is passed through ─────────────────────────────────────
 * "Password is too weak" and "this password has been found in a data breach"
 * are things somebody can act on. The action already turns them into sentences;
 * flattening them into "something went wrong" here would undo that.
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
    ticket?: unknown;
    password?: unknown;
    confirmPassword?: unknown;
  };

  if (
    typeof input.challengeId !== 'string' ||
    typeof input.ticket !== 'string' ||
    typeof input.password !== 'string'
  ) {
    return NextResponse.json(
      { ok: false, message: 'This reset is no longer valid. Start again.' },
      { status: 400 },
    );
  }

  const result = await completePasswordReset({
    challengeId: input.challengeId,
    ticket: input.ticket,
    password: input.password,
    /*
      The app types it twice and checks the match on the phone, so a mismatch
      never reaches here. Defaulting to the same value rather than demanding the
      field keeps the schema's rule — the two must agree — from becoming a
      refusal the app cannot explain.
    */
    confirmPassword:
      typeof input.confirmPassword === 'string' ? input.confirmPassword : input.password,
  });

  /*
   * A field error is still a sentence.
   *
   * `completePasswordReset` answers "Use at least 8 characters" under
   * `fieldErrors.password` and a generic line in `error`, because a browser form
   * paints it beside the field. The phone has one banner, so the field message
   * is the one worth showing when there is one.
   */
  if (!result.ok) {
    const field = Object.values(result.fieldErrors ?? {})
      .flat()
      .filter((message) => typeof message === 'string' && message.length > 0);

    return NextResponse.json({ ok: false, message: field[0] ?? result.error });
  }

  return NextResponse.json({ ok: true });
}
