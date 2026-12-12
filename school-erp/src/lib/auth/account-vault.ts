import 'server-only';

import { cookies } from 'next/headers';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  chunkVault,
  deriveVaultKey,
  openVault,
  sealVault,
  VAULT_COOKIE,
  VAULT_MAX_CHUNKS,
  type StoredEntry,
} from '@/lib/auth/account-seal';
import { MAX_SAVED_ACCOUNTS, type SavedAccount } from '@/lib/auth/account-types';
import type { Database } from '@/types/database';

/**
 * The account vault — every login this browser is holding, other than the one
 * currently in the driving seat.
 *
 * ── What is actually stored, and why it can be ─────────────────────────────
 * Switching accounts without re-typing a password means the browser has to be
 * holding a credential for each account. There is exactly one credential that
 * can mint a session without the password: the refresh token. So that is what
 * is kept — one per account, plus the handful of fields the switcher draws
 * (name, email, role, school).
 *
 * Three things keep that from being a give-away:
 *
 *   1. The cookie is `httpOnly`. No script on the page can read it, which is
 *      the difference between "the browser holds ten refresh tokens" and "ten
 *      refresh tokens are one XSS away from being exfiltrated".
 *   2. The cookie is encrypted (AES-256-GCM) with a key derived from a server
 *      secret. Even handed the raw cookie value — off a proxy log, out of a
 *      backup — it is ciphertext, and GCM means a tampered one is refused
 *      rather than half-parsed.
 *   3. Nothing here is ever sent to the client. The switcher receives
 *      `SavedAccount`, which has no token on it; the token is read on the
 *      server, spent on the server, and rewritten on the server.
 *
 * ── What it does NOT protect against, deliberately ─────────────────────────
 * Anybody sitting at this browser can switch into any saved account without a
 * password. That is not a hole, it is the feature — the same bargain Google's
 * account switcher makes. It is why "Remove from this device" exists, why
 * signing out drops that account from the vault, and why the cookie carries a
 * 30-day life rather than none.
 *
 * ── Why the refresh token in here is not stale ─────────────────────────────
 * A refresh token ROTATES: spending one retires it and issues its replacement.
 * A copy saved at sign-in would therefore be worthless by the time anybody
 * switched back to it — the active session has been rotating it every hour in
 * the middleware, and the vault's copy would name a token the auth server
 * retired long ago.
 *
 * What makes the copy good is WHEN it is taken. `captureActiveAccount()` runs
 * at the moment an account stops being active — immediately before another
 * sign-in, immediately before a switch — and the token it captures is the last
 * one that account will ever be issued, because once its cookie is replaced
 * nothing is left to rotate it. An inactive account's token sits still.
 */

/** The same entry, unpacked, as the server works with it. */
export interface VaultEntry extends SavedAccount {
  refreshToken: string;
}

const MAX_AGE = 60 * 60 * 24 * 30;

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  path: '/',
  maxAge: MAX_AGE,
} as const;

/** The secret the vault key is derived from — see `./account-seal`. */
function vaultKey(): Buffer | null {
  return deriveVaultKey(process.env.AUTH_VAULT_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/* -------------------------------------------------------------------------- */
/* Cookie chunking                                                             */
/* -------------------------------------------------------------------------- */

const pack = (entry: VaultEntry): StoredEntry => ({
  i: entry.userId,
  e: entry.email,
  n: entry.name,
  r: entry.role,
  s: entry.schoolId,
  c: entry.schoolCode,
  m: entry.schoolName,
  t: entry.refreshToken,
  u: entry.lastUsedAt,
});

const unpack = (stored: StoredEntry): VaultEntry => ({
  userId: stored.i,
  email: stored.e ?? null,
  name: stored.n,
  role: stored.r,
  schoolId: stored.s ?? null,
  schoolCode: stored.c ?? null,
  schoolName: stored.m ?? null,
  lastUsedAt: stored.u ?? 0,
  refreshToken: stored.t,
});

/** Read the vault. Safe from a server component — it only reads. */
export async function readVault(): Promise<VaultEntry[]> {
  const key = vaultKey();
  if (!key) return [];

  const store = await cookies();
  let sealed = '';
  for (let index = 0; index < VAULT_MAX_CHUNKS; index += 1) {
    const chunk = store.get(`${VAULT_COOKIE}.${index}`)?.value;
    if (chunk === undefined) break;
    sealed += chunk;
  }
  if (!sealed) return [];

  return (openVault(key, sealed) ?? []).map(unpack);
}

/**
 * Write the vault. Only callable where cookies are writable — a server action
 * or a route handler.
 *
 * If the sealed value would need more chunks than the sweep below can clean up,
 * the least recently used account is dropped and it tries again, so a vault can
 * never grow into a cookie the browser silently refuses.
 */
async function writeVault(entries: VaultEntry[]): Promise<void> {
  const store = await cookies();

  try {
    if (entries.length === 0) {
      for (let index = 0; index < VAULT_MAX_CHUNKS; index += 1) {
        store.delete(`${VAULT_COOKIE}.${index}`);
      }
      return;
    }

    const key = vaultKey();
    if (!key) return;

    let ordered = [...entries].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    let chunks: string[] = [];

    while (ordered.length > 0) {
      chunks = chunkVault(sealVault(key, ordered.map(pack)));
      if (chunks.length <= VAULT_MAX_CHUNKS) break;
      ordered = ordered.slice(0, -1);
    }

    chunks.forEach((chunk, index) =>
      store.set(`${VAULT_COOKIE}.${index}`, chunk, COOKIE_OPTIONS),
    );
    // Anything the previous, longer value left behind. A stale trailing chunk
    // would be concatenated onto the next read and fail the GCM tag, emptying
    // a vault that was perfectly good.
    for (let index = chunks.length; index < VAULT_MAX_CHUNKS; index += 1) {
      store.delete(`${VAULT_COOKIE}.${index}`);
    }
  } catch {
    /**
     * Read-only cookies — a server component reached this by mistake.
     *
     * Unlike the auth cookie in `@/lib/supabase/server`, a refused write here
     * costs nobody their session: the vault is a convenience, and the failure
     * mode is an account that has to be signed into again. So it is swallowed
     * rather than shouted about.
     */
  }
}

/* -------------------------------------------------------------------------- */
/* The public surface                                                          */
/* -------------------------------------------------------------------------- */

/** The vault as the browser may see it — every token stripped. */
export async function listSavedAccounts(): Promise<SavedAccount[]> {
  const entries = await readVault();
  return entries
    .map((entry): SavedAccount => ({
      userId: entry.userId,
      email: entry.email,
      name: entry.name,
      role: entry.role,
      schoolId: entry.schoolId,
      schoolCode: entry.schoolCode,
      schoolName: entry.schoolName,
      lastUsedAt: entry.lastUsedAt,
    }))
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

/** One saved account, tokens and all. Server-side callers only. */
export async function findVaultEntry(userId: string): Promise<VaultEntry | null> {
  return (await readVault()).find((entry) => entry.userId === userId) ?? null;
}

type Client = SupabaseClient<Database>;

/** The fields the switcher draws, read once per capture. */
async function describeUser(supabase: Client, userId: string, fallbackEmail: string | null) {
  const { data } = await supabase
    .from('profiles')
    // Explicit FK, not bare `schools(...)` — see the note in
    // `@/lib/auth/session.ts`'s `getSession` for why `chat_blocks` makes the
    // bare form ambiguous (PGRST201).
    .select('full_name, email, role, school_id, is_active, schools!profiles_school_id_fkey(name, code)')
    .eq('id', userId)
    .maybeSingle();

  // PostgREST returns an embedded to-one as an object, but the generated types
  // are not always sure of that — normalise both shapes rather than cast.
  const embedded = data?.schools as
    | { name: string; code: string }
    | { name: string; code: string }[]
    | null
    | undefined;
  const school = Array.isArray(embedded) ? (embedded[0] ?? null) : (embedded ?? null);

  return {
    email: data?.email ?? fallbackEmail,
    name: data?.full_name ?? data?.email ?? fallbackEmail ?? 'Account',
    role: data?.role ?? 'staff',
    schoolId: data?.school_id ?? null,
    schoolCode: school?.code ?? null,
    schoolName: school?.name ?? null,
    isActive: data?.is_active !== false,
  };
}

/** Add or replace one account, newest-used first, evicting at the cap. */
export async function rememberAccount(entry: VaultEntry): Promise<void> {
  const existing = await readVault();
  const without = existing.filter((saved) => saved.userId !== entry.userId);

  // The cap bites only on a genuinely new account: re-saving one already held
  // must never evict somebody.
  const kept = [entry, ...without].slice(0, MAX_SAVED_ACCOUNTS);
  await writeVault(kept);
}

/**
 * Save whoever is signed in right now, with the refresh token they are holding
 * at this instant.
 *
 * Call this immediately BEFORE anything that replaces the auth cookie — another
 * sign-in, a switch. See the header: the value of the captured token comes
 * entirely from being taken at the last moment it can rotate.
 *
 * Returns the entry it wrote, so a caller that is about to gamble the session
 * on somebody else's token has something to restore from.
 */
export async function captureActiveAccount(supabase: Client): Promise<VaultEntry | null> {
  /**
   * `getSession()`, not `getUser()` or `getClaims()` — and that is not the
   * mistake G9 exists to catch.
   *
   * G9's rule is that a routing or authorisation DECISION may not rest on an
   * unverified cookie. Nothing is being decided here. The refresh token is
   * needed as an opaque string to hand back to the auth server later, and the
   * auth server is what will judge it; a forged one buys the forger a session
   * they already had the cookie for. The identity written alongside it comes
   * from the same cookie the caller is already authenticated by.
   */
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (!session?.refresh_token || !session.user) return null;

  const described = await describeUser(supabase, session.user.id, session.user.email ?? null);
  if (!described.isActive) return null;

  const entry: VaultEntry = {
    userId: session.user.id,
    email: described.email,
    name: described.name,
    role: described.role,
    schoolId: described.schoolId,
    schoolCode: described.schoolCode,
    schoolName: described.schoolName,
    lastUsedAt: Math.floor(Date.now() / 1000),
    refreshToken: session.refresh_token,
  };

  await rememberAccount(entry);
  return entry;
}

/**
 * Save an account from a session that has just been minted — the sign-in and
 * OTP paths, where the session is in hand but the cookie round trip has not
 * happened yet.
 */
export async function rememberSession(
  supabase: Client,
  session: { user: { id: string; email?: string | null }; refresh_token: string },
): Promise<void> {
  const described = await describeUser(supabase, session.user.id, session.user.email ?? null);
  if (!described.isActive) return;

  await rememberAccount({
    userId: session.user.id,
    email: described.email,
    name: described.name,
    role: described.role,
    schoolId: described.schoolId,
    schoolCode: described.schoolCode,
    schoolName: described.schoolName,
    lastUsedAt: Math.floor(Date.now() / 1000),
    refreshToken: session.refresh_token,
  });
}

/** Drop one account from this browser. */
export async function dropAccount(userId: string): Promise<void> {
  const remaining = (await readVault()).filter((entry) => entry.userId !== userId);
  await writeVault(remaining);
}

/** Drop every account. Signing out of all of them, and nothing less. */
export async function clearVault(): Promise<void> {
  await writeVault([]);
}
