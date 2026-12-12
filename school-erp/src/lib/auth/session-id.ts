/**
 * Which SESSION is this, as opposed to which account?
 *
 * ── Why the application has to care ────────────────────────────────────────
 * Until 0343 it did not. The active school and role lived on the single
 * `profiles` row, so "who is signed in" and "what is this browser looking at"
 * were the same question and had the same answer — which is exactly the bug:
 * an account signed in on two machines had one identity between them, and a
 * door entered on either rewrote the other. 0343 moves the identity into
 * `session_identity`, keyed on the `session_id` claim, and this is how the
 * server names the key.
 *
 * ── Why the payload is read rather than verified ───────────────────────────
 * Every caller here is holding a token it did not get from the browser: it was
 * just handed back by `signInWithPassword` / `verifyOtp`, or it has already
 * been through `getClaims()`, which checks the ES256 signature against the
 * project's JWKS. There is nothing left to verify.
 *
 * And the claim is not trusted on its own regardless. `activate_membership`
 * and `enter_parent_door` both refuse a `p_session` that is not a live
 * `auth.sessions` row belonging to `p_user`, so the worst a wrong value can do
 * is fail to pin — never pin somebody else's browser to this school.
 */
export function sessionIdFromToken(accessToken: string | null | undefined): string | null {
  if (!accessToken) return null;

  const payload = accessToken.split('.')[1];
  if (!payload) return null;

  try {
    // base64url, and `Buffer.from(..., 'base64')` tolerates the URL alphabet —
    // but not the missing padding, which is why it is put back.
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(padded + '='.repeat((4 - (padded.length % 4)) % 4), 'base64').toString('utf8');
    const claims = JSON.parse(decoded) as { session_id?: unknown };

    return typeof claims.session_id === 'string' && claims.session_id ? claims.session_id : null;
  } catch {
    // A token this malformed is about to fail somewhere far louder. Not pinning
    // is the safe outcome: the session falls back to the profile and behaves
    // exactly as it did before 0343.
    return null;
  }
}
