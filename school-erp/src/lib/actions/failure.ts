/**
 * What KIND of failure this was — the one fact a `{ ok: false, error: string }`
 * could never carry, and the one the popup needs most.
 *
 * Before this, every failure arrived at the browser as a single sentence and the
 * toast layer had exactly one move: paint it red. So a clerk saw the same red
 * bar for four unrelated situations —
 *
 *   * "the name you typed is taken"          — they can fix it in five seconds
 *   * "you do not have permission"           — an administrator must act
 *   * "the connection dropped"               — nothing was saved; try again
 *   * "column does not exist"                — a software fault; retrying is futile
 *
 * — and no way to tell which. The receipt-allocation bug
 * ([[receipt-allocations-fail-missing-column]]) is what that costs: the money
 * went in, nothing was settled, and the only thing on screen was "Something
 * went wrong. Please try again." A clerk who cannot tell a rule from a fault
 * retries a fault, and retrying is how one lost payment becomes two.
 *
 * This module is deliberately framework-free and client-safe: `result.ts`
 * (server-only) classifies a raw Postgres error here on its way out, and
 * `components/feedback/notice.tsx` turns the same kind into copy on the way in.
 * Neither imports the other.
 */

/** The fault families the product distinguishes when it talks to a human. */
export type FailureKind =
  /* --- the product working: a rule refusing, and the user can act --------- */
  | 'validation' // the form's own fields are wrong
  | 'conflict' // 23505 — that value is already on file
  | 'in_use' // 23503 — something still points at this
  | 'range' // 23514 — a number or date outside what is allowed
  | 'overlap' // 23P01 — that period already has a record
  | 'not_found' // PGRST116 — deleted, or in another year
  | 'refused' // P0001 — one of our own guards, with its own sentence
  | 'permission' // 42501 — this account may not do this
  /* --- the environment: nothing was the user's doing ---------------------- */
  | 'session' // signed out mid-action
  | 'offline' // the request never left the device
  | 'timeout' // the database stopped answering
  | 'busy' // too many writers at once; worth retrying
  /* --- a defect: retrying will not help ---------------------------------- */
  | 'database' // schema, grant or RPC mismatch
  | 'storage' // the file half of a save
  | 'unknown';

/**
 * Kinds whose own sentence is better than anything we can write here.
 *
 * `refused` is the load-bearing member: every `RAISE EXCEPTION` this app wrote
 * carries a sentence composed for a human ("A fare a family has paid cannot be
 * re-priced"), and `describeError` already appends its HINT. Replacing that
 * with a generic title would undo the work of ~200 guards.
 *
 * The inverse matters just as much. `database` messages name constraints and
 * columns that nobody outside the schema has heard of; showing one to a parent
 * is noise wearing the costume of detail. Those are replaced, and the raw text
 * goes to the error log instead — 0345.
 */
export const KEEPS_OWN_MESSAGE: ReadonlySet<FailureKind> = new Set<FailureKind>([
  'refused',
  'conflict',
  'in_use',
  'range',
  'overlap',
  'not_found',
  'permission',
  'validation',
]);

/** Kinds where trying the same thing again can genuinely succeed. */
export const RETRYABLE: ReadonlySet<FailureKind> = new Set<FailureKind>([
  'offline',
  'timeout',
  'busy',
]);

/**
 * Kinds that are a rule speaking rather than a breakage — drawn amber, not red.
 *
 * The tone is not decoration. Red is the colour this product uses for "the
 * software failed"; using it for "that class name is taken" trains everyone to
 * ignore red, which is precisely when the missing-column red bar gets waved
 * through.
 */
export const IS_RULE: ReadonlySet<FailureKind> = new Set<FailureKind>([
  'validation',
  'conflict',
  'in_use',
  'range',
  'overlap',
  'not_found',
  'refused',
  'permission',
]);

/**
 * Postgres and PostgREST codes, mapped to a family.
 *
 * Kept aligned with `EXPECTED_CODES` in `lib/error-report.ts`: everything that
 * maps to a member of `IS_RULE` here is a code that log deliberately drops, and
 * everything else is a code it deliberately keeps. If the two lists ever
 * disagree, the log is either drowning or blind.
 */
const CODE_KINDS: Record<string, FailureKind> = {
  // Rules refusing.
  '23505': 'conflict',
  '23503': 'in_use',
  '23514': 'range',
  '23P01': 'overlap',
  P0001: 'refused',
  '42501': 'permission',
  PGRST116: 'not_found',
  PGRST204: 'database', // column not found in the schema cache
  PGRST202: 'database', // no function matches — an RPC overload moved
  PGRST301: 'session', // JWT expired

  // The database stopped answering, or was too busy to.
  '57014': 'timeout', // statement cancelled — a query over the limit
  '57P01': 'timeout', // admin shutdown mid-statement
  '57P03': 'busy', // cannot connect now, starting up
  '08000': 'timeout',
  '08001': 'timeout',
  '08003': 'timeout',
  '08006': 'timeout',
  '53300': 'busy', // too many connections
  '53400': 'busy', // configuration limit exceeded
  '55P03': 'busy', // lock not available
  '40001': 'busy', // serialization failure — safe to retry
  '40P01': 'busy', // deadlock detected

  /*
   * The auth server's vocabulary, which is not SQLSTATE.
   *
   * Everything above is a Postgres or PostgREST code. `supabase.auth.*` fails
   * with an `AuthApiError` carrying a snake_case `code` and HTTP 400 — and 400
   * matches none of the status rules below, so every one of these used to fall
   * through to `if (code) return 'database'`.
   *
   * On the login page that was a real defect, not a cosmetic one. `database`
   * is deliberately NOT in `KEEPS_OWN_MESSAGE`, so one mistyped password threw
   * away "Incorrect username or password." and showed "Something went wrong /
   * This did not complete, and nothing was saved. / Try again. If it happens
   * twice, it has been reported — quote the reference below." — generic where
   * the cause was known, and inviting the person to quote a reference for
   * their own typo. It is the exact failure this whole module exists to
   * prevent, on the most-used screen in the product.
   *
   * These map to `IS_RULE` families on purpose, which keeps this table
   * agreeing with `EXPECTED_AUTH_CODES` in `lib/observability/expected.ts` as
   * the note above requires: a rule refusing here is a row the log drops
   * there. The auth codes that mean an OUTAGE rather than a typo are below
   * them, outside `IS_RULE`, and stay reported.
   */
  /*
   * `refused` rather than `validation` or `not_found` for the sign-in family,
   * even where those read closer to the cause. Both of those carry a `next`
   * that would be false HERE: `validation` says "the fields needing attention
   * are marked in red below" and these actions return no field errors, and
   * `not_found` says "refresh the list, and check the year selector at the
   * top", which a login page does not have. `refused` is the one rule family
   * with no next step of its own, so the action's sentence stands alone —
   * which is exactly right when the sentence already says what to do.
   */
  invalid_credentials: 'refused', // wrong username or password
  user_not_found: 'refused', // no such account
  email_not_confirmed: 'refused', // the link in the mailbox is still unopened
  phone_not_confirmed: 'refused',
  otp_expired: 'refused', // ask for another code
  same_password: 'refused', // "must differ from your current one"
  weak_password: 'refused', // the auth server names the length it wants
  email_address_invalid: 'refused',

  // These four DO have a record on the other side, so "Already on file —
  // change it, or open the record that already has it" is the right next step.
  email_exists: 'conflict',
  phone_exists: 'conflict',
  user_already_exists: 'conflict',
  identity_already_exists: 'conflict',

  // Auth failures that are capacity, not conduct. `busy` and `timeout` are
  // RETRYABLE and say so; `database` would have told the user not to bother.
  over_request_rate_limit: 'busy',
  over_email_send_rate_limit: 'busy',
  over_sms_send_rate_limit: 'busy',
  request_timeout: 'timeout',
  // `unexpected_failure`, `email_address_not_authorized` and the
  // `hook_*`/`saml_*`/`*_provider_disabled` families are left to the
  // `if (code) return 'database'` fallback below, which is the right answer
  // for them: a fault or a misconfiguration, nothing was sent, and retrying
  // will not help until somebody changes something.

  // Defects. Retrying cannot help; someone has to ship a fix or run a migration.
  '42703': 'database', // column does not exist
  '42P01': 'database', // relation does not exist — a migration never ran
  '42883': 'database', // function does not exist — an RPC signature moved
  '42704': 'database', // undefined object
  '42601': 'database', // syntax error
  '42P02': 'database',
  '23502': 'database', // not-null violation the form never asked about
  '22P02': 'database', // invalid text representation
  '22003': 'database', // numeric out of range
  '22007': 'database', // invalid date format reaching SQL
  P0002: 'database', // no_data_found inside a function
};

/**
 * Message shapes, for the failures that arrive with no code at all.
 *
 * A dropped connection is the important one: `fetch` rejects with a bare
 * `TypeError: Failed to fetch`, which has no `code`, reads like a programming
 * mistake, and used to land in the toast verbatim. On a phone in a corridor
 * that is the single most common failure this product has, and it was also its
 * worst-explained.
 */
const MESSAGE_KINDS: ReadonlyArray<[RegExp, FailureKind]> = [
  [/failed to fetch|fetch failed|networkerror|network request failed|load failed|err_internet_disconnected|err_network/i, 'offline'],
  [/aborted|abort ?error|timed? ?out|etimedout|econnreset|statement timeout|canceling statement/i, 'timeout'],
  [/jwt expired|jwt is expired|invalid claim|auth session missing|refresh token|not authenticated|unauthorized/i, 'session'],
  [/too many connections|connection pool|server is starting up|rate ?limit|too many requests/i, 'busy'],
  [/bucket not found|object not found|payload too large|invalid_mime_type|exceeded the maximum allowed size/i, 'storage'],
  [/permission denied|row-level security|insufficient privilege/i, 'permission'],
];

/** The Postgres/PostgREST fields a failure may arrive with. */
interface ErrorLike {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
  name?: unknown;
  status?: unknown;
  statusCode?: unknown;
}

/**
 * Sort any thrown thing into one family. Never throws — a classifier that can
 * fail is a second error on the way to reporting the first.
 */
export function classifyFailure(error: unknown): FailureKind {
  if (!error) return 'unknown';

  if (typeof error === 'string') return fromMessage(error) ?? 'unknown';

  if (typeof error === 'object') {
    const e = error as ErrorLike;

    const code = typeof e.code === 'string' ? e.code : undefined;
    if (code && CODE_KINDS[code]) return CODE_KINDS[code];
    // An unmapped 42xxx is still a schema fault: undefined_*, wrong_*, datatype
    // mismatch. Better a truthful "software fault" than "something went wrong".
    if (code && /^42/.test(code)) return 'database';
    if (code && /^08/.test(code)) return 'timeout';

    const status = numberish(e.status) ?? numberish(e.statusCode);
    if (status === 401 || status === 403) {
      // 401 is an expired token; 403 is a live session without the grant.
      return status === 401 ? 'session' : 'permission';
    }
    if (status === 404) return 'not_found';
    if (status === 408 || status === 504) return 'timeout';
    if (status === 429 || status === 503) return 'busy';

    if (e.name === 'AbortError' || e.name === 'TimeoutError') return 'timeout';

    const fromText =
      (typeof e.message === 'string' ? fromMessage(e.message) : undefined) ??
      (typeof e.details === 'string' ? fromMessage(e.details) : undefined);
    if (fromText) return fromText;

    if (code) return 'database';
  }

  return 'unknown';
}

function fromMessage(message: string): FailureKind | undefined {
  for (const [pattern, kind] of MESSAGE_KINDS) {
    if (pattern.test(message)) return kind;
  }
  return undefined;
}

function numberish(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

/** Does this failure deserve red, or amber? */
export function toneOf(kind: FailureKind): 'error' | 'warning' {
  return IS_RULE.has(kind) ? 'warning' : 'error';
}
