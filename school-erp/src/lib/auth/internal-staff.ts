/**
 * The SchoolRadar team: employees who sign in with Google and open schools to
 * help them (0707).
 *
 * Kept free of `server-only` and `next/headers` so the middleware, the Google
 * callback and the CRM's mirror can all import the same constants.
 *
 * ── The rule ───────────────────────────────────────────────────────────────
 * Who may sign in: a verified Google account on one of `INTERNAL_STAFF_DOMAINS`
 * that is ALSO on `internal_staff` (kept from the CRM) with sign-in allowed.
 * What they may do in a school: always read; write while their access level in
 * the CRM is `write` and its end date (if any) has not passed. Schools have no
 * say in it.
 */

export const INTERNAL_STAFF_DOMAINS = ['eduorbiqtech.com', 'schoolradar.in'] as const;

/** The coarse profile role of an internal-staff account. Never a session's role inside a school. */
export const INTERNAL_STAFF_ROLE = 'internal_staff';

/** A Google sign-up that is not on the list. The middleware signs it out on sight. */
export const GOOGLE_UNLINKED_ROLE = 'google_unlinked';

/** Where an employee picks the school to open. */
export const STAFF_ACCESS_ROUTE = '/staff-access';

/**
 * Set by the middleware on the request it forwards, for an employee standing in
 * a school: `read` or `write`. Stripped from whatever the browser sent first, so
 * the server only ever sees the middleware's own answer.
 */
export const STAFF_MODE_HEADER = 'x-sr-staff-mode';

/**
 * Sent to the database on service-role requests made while serving a
 * read-only staff session. `sr_pre_request()` turns it into a read-only
 * transaction. It can only take write access away, so it needs no secret.
 */
export const READ_ONLY_DB_HEADER = 'x-sr-read-only';

export type StaffMode = 'read' | 'write';

export function normaliseStaffEmail(email: string | null | undefined): string {
  return (email ?? '').trim().toLowerCase();
}

/** Is this address on one of the two company domains? Says nothing about the list. */
export function isInternalStaffDomain(email: string | null | undefined): boolean {
  const value = normaliseStaffEmail(email);
  const at = value.lastIndexOf('@');
  if (at <= 0) return false;
  const domain = value.slice(at + 1);
  return (INTERNAL_STAFF_DOMAINS as readonly string[]).includes(domain);
}

export function parseStaffMode(value: string | null | undefined): StaffMode | null {
  return value === 'read' || value === 'write' ? value : null;
}

/** The sentence a refused write shows an employee. */
export const STAFF_READ_ONLY_MESSAGE =
  'You have read-only access. Ask your manager to give you write access in the CRM (SchoolRadar → Team school access).';
