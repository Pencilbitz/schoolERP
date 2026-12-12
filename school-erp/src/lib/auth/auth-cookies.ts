/**
 * Which cookie writes are allowed to END a session.
 *
 * A blanked auth cookie (`{ value: '', maxAge: 0 }`) is a CLAIM that this
 * browser has no session, and auth-js makes that claim for reasons that have
 * nothing to do with the user: a refresh that lost a rotation race, a session
 * object it could not parse, a token endpoint that answered 400 while the
 * access token in hand was still perfectly good. Carried to the browser, the
 * claim becomes true — the credential is gone and the next request lands on
 * /login. That is the "logged out at random" this project has chased for
 * weeks; see `@/lib/auth/auth-failure` for the other half of the rule.
 *
 * So deletions are held back unless somebody deliberately signed out. The one
 * thing given up is the ability to delete a cookie we were not sure about: if
 * the token really is dead the very next request is answered authoritatively,
 * and the caller replays the held deletions then.
 *
 * ── Why this is not simply "drop every blank auth write" ────────────────────
 * `@supabase/ssr` splits a session across `…-auth-token.0`, `.1`, … when it is
 * too big for one cookie, and the number of chunks changes with the size of
 * the token. So a perfectly ordinary refresh emits a batch that BLANKS the
 * chunks the new value no longer needs alongside the chunks it writes. Hold
 * those back and the browser keeps a stale `.1` behind a fresh `.0`;
 * `combineChunks` then joins two generations of token into a string that is
 * not JSON, `@supabase/ssr` treats the whole cookie as absent — and the user
 * is signed out by the very guard that exists to keep them in.
 *
 * The distinction is the rest of the batch. A deletion that arrives ALONGSIDE
 * a new value for the same storage key is that write tidying up after itself,
 * and must go through. A batch that only blanks is a teardown, and is what
 * this holds.
 */

/** One cookie write, shaped as `@supabase/ssr` hands it to a `setAll`. */
export type CookieWrite<Options> = { name: string; value: string; options: Options };

/**
 * Supabase stores the session under `sb-<project-ref>-auth-token`, chunk
 * suffixes included.
 *
 * The PKCE code verifiers parked beside it — `…-auth-token-code-verifier`,
 * `…-flows-code-verifier`, `…-flow-<id>-code-verifier` — match that prefix but
 * are NOT the session. They are one-use scratch values, and holding their
 * deletion leaves a spent verifier where the next sign-in will read it and be
 * refused by the token endpoint. Only the session is worth protecting; the
 * scratch is worth clearing.
 */
export function isAuthCookie(name: string): boolean {
  return name.includes('-auth-token') && !name.endsWith('-code-verifier');
}

/** `sb-x-auth-token.1` and `sb-x-auth-token` are the same stored session. */
const CHUNK_SUFFIX = /\.(?:0|[1-9][0-9]*)$/;

export function authCookieKey(name: string): string {
  return name.replace(CHUNK_SUFFIX, '');
}

/**
 * Splits a batch of cookie writes into the ones to carry and the auth-cookie
 * deletions that are only a claim of sign-out.
 *
 * @param signingOut the caller deliberately ended the session — then nothing
 * is held back, because the deletions are the point.
 */
export function partitionAuthCookieWrites<Options>(
  cookiesToSet: readonly CookieWrite<Options>[],
  { signingOut = false }: { signingOut?: boolean } = {},
): { writes: CookieWrite<Options>[]; suppressed: CookieWrite<Options>[] } {
  if (signingOut) return { writes: [...cookiesToSet], suppressed: [] };

  // The storage keys this batch is writing a real value for. Their blanks are
  // stale-chunk cleanup, not a teardown — see the header.
  const rewritten = new Set<string>();
  for (const cookie of cookiesToSet) {
    if (cookie.value !== '' && isAuthCookie(cookie.name)) {
      rewritten.add(authCookieKey(cookie.name));
    }
  }

  const writes: CookieWrite<Options>[] = [];
  const suppressed: CookieWrite<Options>[] = [];

  for (const cookie of cookiesToSet) {
    const endsTheSession =
      cookie.value === '' &&
      isAuthCookie(cookie.name) &&
      !rewritten.has(authCookieKey(cookie.name));

    if (endsTheSession) suppressed.push(cookie);
    else writes.push(cookie);
  }

  return { writes, suppressed };
}
