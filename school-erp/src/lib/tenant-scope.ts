import type { SupabaseClient } from '@supabase/supabase-js';

import { isMasterHost, subdomainFromHost } from '@/lib/tenant-host';
import type { Database } from '@/types/database';

/**
 * What an address MEANS — and, when it names a school, which one.
 *
 * ── Why this is separate from `tenant-host` ────────────────────────────────
 * `tenant-host` answers a question about a string: which label sits beneath the
 * deployment domain. It is pure, synchronous and has no dependencies, which is
 * what lets it run in the middleware on every request without costing anything.
 *
 * This asks the next question — "is that label a school, and which?" — and the
 * only thing that can answer it is the database. Keeping the two apart is what
 * stops the cheap check from dragging a round trip in behind it, and it is why
 * the cache below only ever has to hold names that already got past the pure
 * one.
 *
 * ── Why the app needs it at all ────────────────────────────────────────────
 * Until this existed the subdomain was decoration. It picked the crest on the
 * sign-in card (`brandingForHost`) and it narrowed the door list
 * (`choose-school`), and after sign-in nothing looked at the address again —
 * because the tenant a session can read is `profiles.school_id`, which RLS
 * keys off, and no part of the routing compared the two.
 *
 * So a session opened at one school kept working at every other school's
 * address. `greenwood.example.com/students` and `oakridge.example.com/students`
 * served the SAME rows — whichever school the profile happened to point at —
 * under whichever crest the address happened to draw. Nothing leaked between
 * tenants, because RLS was never fooled; what leaked was the truth of the
 * address. A head teacher looking at Oakridge's banner was reading Greenwood's
 * register, and there was nothing on the page to say so.
 *
 * The boundary this restores is the one the architecture always claimed
 * (§02.2): the host names the tenant, and a session that does not belong to it
 * does not get to render under it.
 */
export type HostScope =
  /**
   * No school in the address: localhost, a preview deploy, the apex, `app.`,
   * `www.`. The session's own `school_id` decides everything, exactly as it did
   * before this module existed. This is the ordinary answer in development and
   * the reason none of the enforcement below fires there.
   */
  | { kind: 'neutral' }
  /** `master.<domain>` — the platform console, which belongs to no tenant. */
  | { kind: 'master' }
  /** A registered, active school. `schoolId` is the tenant this address IS. */
  | { kind: 'tenant'; subdomain: string; schoolId: string }
  /**
   * The address named a school, and there is no such school — a typo, a
   * subdomain released when a tenant was deleted, or a school deactivated since
   * the link was sent.
   *
   * Deliberately its own answer rather than folded into `neutral`. Treating it
   * as neutral is what made `notaschool.example.com/dashboard` serve whatever
   * school the visitor was signed into: an address that names nothing must not
   * quietly become an address that names you.
   */
  | { kind: 'unknown'; subdomain: string };

/**
 * How long a resolved subdomain is trusted without asking again.
 *
 * A school's subdomain changes when somebody edits it in settings, which is
 * rare and never urgent — and the old address keeping the old crest for a few
 * minutes is a smaller cost than a database round trip on every document
 * request, which is precisely what the middleware spent months removing.
 */
const HIT_TTL_MS = 5 * 60 * 1000;

/**
 * Misses expire much sooner, because a miss is what a school looks like in the
 * minutes BEFORE somebody finishes provisioning it. Caching "no such school"
 * for five minutes would mean a new tenant's address answers 404 for five
 * minutes after it starts working, and the person testing it would reasonably
 * conclude it does not work.
 */
const MISS_TTL_MS = 30 * 1000;

/**
 * `subdomain → school id, or null for a definite miss`.
 *
 * Module scope, so it lives as long as the serverless instance and is shared by
 * every request that instance handles. Nothing here is per-user — a subdomain
 * resolves to the same school for everybody, signed in or not — so there is no
 * session state to leak between requests.
 */
const cache = new Map<string, { schoolId: string | null; at: number }>();

/**
 * A cap, so a flood of junk subdomains cannot grow this without bound.
 *
 * `notaschool1.example.com`, `notaschool2…` are free to generate and each one
 * is a distinct key. The map is cleared wholesale rather than evicted in LRU
 * order: the entries are worth microseconds each, and the only thing that
 * matters is that the map cannot become the memory leak.
 */
const MAX_ENTRIES = 500;

/**
 * Resolve a Host header to the tenant it names.
 *
 * @param supabase a client the caller already has. The middleware creates one
 *   per request to refresh the auth cookie; making a second one here would pay
 *   for the same thing twice. `school_by_subdomain` is `security definer` and
 *   granted to `anon`, so an unauthenticated client resolves it fine — this is
 *   the same call the sign-in page's crest already makes.
 *
 * ── Failure is neutral, never unknown ──────────────────────────────────────
 * If the lookup ERRORS — a timeout, a 5xx, the database having a bad minute —
 * the answer is `neutral`, not `unknown`. The distinction is the same one the
 * middleware draws everywhere else, and for the same reason: no answer is not a
 * negative answer. Reading a failed call as "there is no such school" would
 * turn one blip into every tenant's address answering 404 at once, which is the
 * whole product being down because one query was slow.
 *
 * Neutral degrades to exactly the behaviour that shipped before this module:
 * the profile decides. That is weaker than the boundary, and it is correct
 * while we do not know.
 */
export async function resolveHostScope(
  supabase: SupabaseClient<Database>,
  host: string | null | undefined,
): Promise<HostScope> {
  if (isMasterHost(host)) return { kind: 'master' };

  const subdomain = subdomainFromHost(host);
  if (!subdomain) return { kind: 'neutral' };

  const cached = cache.get(subdomain);
  if (cached && Date.now() - cached.at < (cached.schoolId ? HIT_TTL_MS : MISS_TTL_MS)) {
    return cached.schoolId
      ? { kind: 'tenant', subdomain, schoolId: cached.schoolId }
      : { kind: 'unknown', subdomain };
  }

  let schoolId: string | null;
  try {
    // The same `security definer` lookup the sign-in crest uses (0010). It
    // filters on `is_active`, so a deactivated school resolves to nothing and
    // its address stops serving the app — which is the intended reading of
    // deactivation, not an accident of this call.
    const { data, error } = await supabase.rpc('school_by_subdomain', { p_subdomain: subdomain });
    if (error) return { kind: 'neutral' };
    schoolId = data?.[0]?.id ?? null;
  } catch {
    return { kind: 'neutral' };
  }

  if (cache.size >= MAX_ENTRIES) cache.clear();
  cache.set(subdomain, { schoolId, at: Date.now() });

  return schoolId
    ? { kind: 'tenant', subdomain, schoolId }
    : { kind: 'unknown', subdomain };
}

/**
 * Drop a subdomain from the cache.
 *
 * Called when a school's address changes under us — renaming a subdomain in
 * settings, or provisioning a tenant — so the new address works on the next
 * request rather than at the end of the TTL. Best-effort by nature: it only
 * clears the instance that handles the call, and the TTL is what makes the
 * others correct. That is why the TTLs above are short enough to be a fallback
 * rather than a promise.
 */
export function forgetHostScope(subdomain: string | null | undefined): void {
  if (subdomain) cache.delete(subdomain.trim().toLowerCase());
}

/**
 * Where a session standing at this address is allowed to be.
 *
 * ── Why this is a pure function and not four `if`s in the middleware ───────
 * It was four `if`s in the middleware, and the trouble with that is the same
 * trouble `meansSignedOut` was extracted to fix: the rule was only observable
 * by reading it. A routing contract that can only be checked by eye is one
 * where the next rule added quietly contradicts an older one — and the failure
 * mode here is a redirect loop or a school rendering under another school's
 * name, neither of which announces itself in review.
 *
 * As a function it can be asked all sixteen combinations directly, which is
 * what `scripts/ci/routing.mjs` does. The middleware then has one decision to
 * apply rather than four to keep in order.
 *
 * `unknown` is NOT decided here. It is refused before the profile is ever
 * loaded, because it is refused for everybody — see the middleware.
 */
export type HostVerdict =
  | { action: 'pass' }
  | { action: 'redirect'; path: string; host?: string };

export function hostVerdict(
  scope: HostScope,
  profile: { role?: string | null; school_id?: string | null } | null,
  hosts: { app: string; master: string },
): HostVerdict {
  // No school in the address — dev, previews, the plain app. The profile
  // decides, exactly as it did before any of this existed.
  if (scope.kind === 'neutral') return { action: 'pass' };

  if (scope.kind === 'master') {
    // The console's address has no tenant app behind it. An operator carries on
    // to the role rules, which pin them to `/master`.
    if (profile?.role === 'super_admin') return { action: 'pass' };
    return { action: 'redirect', path: '/', host: hosts.app };
  }

  if (scope.kind === 'tenant') {
    // Operators live outside every tenant; their panel is at one address and
    // this is not it.
    if (profile?.role === 'super_admin') {
      return { action: 'redirect', path: '/master', host: hosts.master };
    }

    /**
     * Signed in to a different school than the one on the door — including the
     * null case, which at a tenant address is not somebody who needs `/setup`.
     *
     * The chooser narrows to this address and walks them through if they hold
     * exactly one door here, so the common case (a teacher at two schools
     * following a bookmark) costs one tap and no explanation.
     */
    if (profile?.school_id !== scope.schoolId) {
      return { action: 'redirect', path: '/choose-school' };
    }
  }

  return { action: 'pass' };
}
