/**
 * The shape of a saved account as the BROWSER is allowed to see it.
 *
 * Deliberately in its own module, with no `server-only` import and no secrets:
 * the switcher is a client component, so this type crosses the boundary, and
 * the refresh token that actually does the switching must not cross with it.
 * That token lives in `@/lib/auth/account-vault` and never leaves the server —
 * see the header there for why that separation is the whole security model.
 */
export interface SavedAccount {
  userId: string;
  email: string | null;
  name: string;
  role: string;
  schoolId: string | null;
  schoolCode: string | null;
  schoolName: string | null;
  /** Unix seconds. Orders the list, and decides who is evicted at the cap. */
  lastUsedAt: number;
}

/**
 * How many logins one browser may hold at once.
 *
 * A cap rather than a limit of taste: every saved account is a live refresh
 * token sitting in one cookie, and the cookie has a size the browser will not
 * grow past. Ten fits comfortably inside the chunking the vault does; the
 * eleventh evicts whichever account has gone longest without being used.
 */
export const MAX_SAVED_ACCOUNTS = 10;
