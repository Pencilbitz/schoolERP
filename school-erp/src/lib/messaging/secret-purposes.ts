/**
 * The purposes whose MESSAGE BODY is itself the secret.
 *
 * ── Why this is one module and not two matching lists ─────────────────────
 * It was two. `SECRET_PURPOSES` in `lib/messaging/send.ts` suppresses the
 * preview as the row is written; `CREDENTIAL_PURPOSES` in
 * `features/parents/message-history.ts` withholds the wording of a row that is
 * already in the table — and that second one is the only defence for every
 * credential SMS sent before the first existed, each of which still carries a
 * working portal password. Both comments said "keep this in step with the
 * other", which is a convention, and a purpose added to one and not the other
 * is a password back on a family's screen. A shared constant is how that stops
 * being a convention.
 *
 * ── Why it lives in `lib/` and not beside either reader ───────────────────
 * `send.ts` is `server-only` and pulls in six provider SDKs; the portal's
 * message history has no business importing any of that to learn nine
 * strings. This module imports nothing, so either side can hold it, and so can
 * a unit test.
 *
 * ── Why a list and not a pattern ──────────────────────────────────────────
 * A substring match on "login" or "password" would swallow `fee.reminder` the
 * day somebody renames it, and would miss `admission.credentials` entirely.
 *
 * ── What is NOT suppressed ────────────────────────────────────────────────
 * The ROW. "Credentials went to this number at 10:04" is the whole point of
 * the log and the only place that answer exists — a family that did not ask
 * for a password reset needs to see that one happened. It is the CONTENT that
 * is dropped.
 *
 * The mobile client mirrors this list (see the note above `familyVisibleBody`);
 * it is named, rather than nested in a condition, so that it can be mirrored
 * and checked against at all.
 */
export const SECRET_PURPOSES: ReadonlySet<string> = new Set([
  /* Portal credentials, per surface. */
  'parent.login',
  'parent.password_reset',
  'student.login',
  'admission.login',
  'admission.credentials',
  /*
    Staff credentials, from the credential desk.

    These reach the FAMILY portal too, which is why they are not a staff-only
    concern: `my_message_history` matches `recipient_profile_id` before it
    looks at any address, so when one person is both a teacher and a parent her
    own password SMS appears inside the family portal's window.
  */
  'staff.login',
  'staff.password_reset',
  /*
    The one-time codes.

    These do pass `secret: true` at the call site today. Named here as well
    because the flag has no spelling in the QUEUE — `OutboxMessage` carries no
    such field and the drain sets none — so a queued code would leak however
    carefully the caller passed it.
  */
  'auth.password_reset_code',
  'auth.sign_in_code',
]);
