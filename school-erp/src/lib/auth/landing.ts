/**
 * Where a successful sign-in lands, by role — shared by the password path, the
 * OTP path and the account switcher.
 *
 * Parents and students part company here (0133). A student's portal is about one
 * person and lives at `/my`; a parent's is about their children — one, or three,
 * or a niece admitted last term — and lives at `/parent`, where the first thing
 * on the screen is which child this is. Sending a parent to `/my` worked only
 * for the single-child case the old model could express.
 *
 * Neither is walled off from the other: the middleware lets a family login open
 * both, so a parent who has bookmarked `/my` is not bounced. This is only where
 * they LAND.
 *
 * ── Why it is here rather than inside `actions.ts` ─────────────────────────
 * Switching accounts lands a user exactly as a fresh sign-in does, so the
 * switcher needs this too, and a second copy would drift the first time a
 * portal moved. It cannot be exported from a `'use server'` module — those may
 * export only async functions (G2.1) — so it lives in a plain one.
 */
export function landingFor(role: string | undefined, schoolId: string | null | undefined): string {
  if (role === 'super_admin') return '/master';
  if (role === 'parent') return '/parent';
  if (role === 'student') return '/my';
  return schoolId ? '/dashboard' : '/setup';
}
