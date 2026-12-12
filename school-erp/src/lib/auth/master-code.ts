/**
 * The sign-in code that means "the platform", not a school.
 *
 * ── Why a code at all ───────────────────────────────────────────────────────
 * The login screen asks for a school code before it asks for anything else, and
 * a platform operator does not belong to a school — `profiles.school_id` is
 * null for every one of them. Until this existed the only way in was to borrow
 * some tenant's code (`DEMO01`, in practice) and rely on the sign-in path
 * excusing super admins from the "does this account belong to that school"
 * check. That worked, but it meant the operator's door was whichever customer
 * happened to be first in the list — it would break the day that school was
 * archived, and it put a tenant's code in the platform's audit trail.
 *
 * `MASTER` is that door, named. It resolves through code, not through
 * `schools`, so it cannot be archived, renamed or deleted by anything an
 * operator does inside the console.
 *
 * ── Why it is reserved ──────────────────────────────────────────────────────
 * If a tenant could take the code `MASTER`, its admin would own the operator
 * door — `school_by_code('MASTER')` would start answering with a real school and
 * the branch below would never be reached. Both places that mint a school code
 * refuse it (`schoolSetupSchema`, `provisionTenantSchema`), and migration 0142
 * refuses it in the database as well, because a schema check is the only one of
 * the three that also holds for a hand-written `insert`.
 */
export const MASTER_SCHOOL_CODE = 'MASTER';

/**
 * The same door, as an address: `master.<deployment-domain>`.
 *
 * The login screen stopped asking for a school code, which is what the code
 * above was typed into — so the operator door needed somewhere to be that does
 * not depend on a field. An address is the only thing that names a door before
 * anybody has typed anything.
 *
 * Reserved in three places, and all three must stay in step: `RESERVED` in
 * `@/lib/tenant-host`, `RESERVED_SUBDOMAINS` in the platform tenant schema, and
 * the `schools_subdomain_format` check constraint in the database. The last is
 * the one that also holds for a hand-written insert.
 */
export const MASTER_SUBDOMAIN = MASTER_SCHOOL_CODE.toLowerCase();

/**
 * The sentinel `school.id` for the master door.
 *
 * Deliberately NOT a uuid: every real `schools.id` is one, so anything that
 * mistakes this for a tenant id fails loudly at the first query rather than
 * quietly matching nothing.
 */
export const MASTER_SCHOOL_ID = 'master';

/** Case- and space-insensitive, exactly as `school_by_code` is for real codes. */
export function isMasterCode(code: string | null | undefined): boolean {
  return code?.trim().toUpperCase() === MASTER_SCHOOL_CODE;
}

/**
 * What the login screen draws once `MASTER` is typed.
 *
 * Same shape as a school's public branding so the form's banner, the crest in
 * the left column and the OTP step all render it without a special case. The
 * name is what tells an operator they are at the right door — and tells a
 * parent who mistyped that they are not.
 */
export const MASTER_BRANDING = {
  id: MASTER_SCHOOL_ID,
  name: 'Platform Administration',
  code: MASTER_SCHOOL_CODE,
  logo_url: null,
  address: null,
  phone: null,
  email: null,
  board: null,
} as const;
