import 'server-only';

import { looksLikePhone, phoneLikePattern, samePhone } from '@/lib/auth/identifier';
import { slugify } from '@/lib/format';
import { createAdminClient } from '@/lib/supabase/server';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';

/**
 * Which addresses a sign-in should try, given whatever somebody typed into one
 * field.
 *
 * ── Why this is a library and not part of `features/auth/actions` ──────────
 * Both functions below were written inside that file and were private to it,
 * which was right while the browser form was the only door. It is not any more:
 * the mobile app signs in through `/api/mobile/auth/sign-in`, and a second copy
 * of "what could this identifier mean" is the kind of duplicate that does not
 * fail loudly — it drifts, and the drift shows up as one client being able to
 * sign a parent in by their mobile number while the other cannot.
 *
 * They could not simply be exported from where they were: `actions.ts` carries
 * `'use server'`, so every export there is a server action reachable from any
 * browser — and `candidateEmails` answers "which accounts could this number
 * belong to?", which is an email harvester with a number pad. Here they are
 * ordinary server-side functions, importable by an action or a route handler
 * and reachable from neither.
 *
 * Nothing about the logic changed in the move.
 */

/** The three columns `accountForPhone` decides on. */
interface PhoneProfile {
  id: string;
  email: string | null;
  phone: string | null;
}

/**
 * Find the ONE account at this school reachable by this phone number.
 *
 * ── Why a phone cannot simply be slugified into an address ─────────────────
 * A bare username becomes `<value>@<school-code>.staff.local`, which is a
 * DIFFERENT address at every school. That is correct for an employee id, which
 * is a school's own idea. It is wrong for a phone number, which belongs to the
 * person: typing it at two schools would reach two unrelated accounts, and the
 * one-account-many-schools model would quietly not apply to the very people
 * most likely to need it.
 *
 * So a phone is resolved to a PERSON, and the person's real login is used.
 *
 * ── Why it is scoped to the school being entered ───────────────────────────
 * Numbers are shared: two guardians of different children give the family
 * landline, a school office number gets typed as a fallback. Searching every
 * school at once would make those collide and could sign somebody into a
 * stranger's account. Scoping to the school code that was typed makes a clash
 * rare, and the shared account still works, because it is the SAME person who
 * is found at each of their schools.
 *
 * Ambiguity is still possible inside one school, and is refused rather than
 * guessed — `null` sends the caller back to the ordinary username path, which
 * fails closed with "incorrect username or password".
 *
 * ── Why the admin client and not an RPC ────────────────────────────────────
 * Sign-in runs before a session exists, so a database function would have to be
 * callable by `anon` — and a phone-to-email lookup open to the internet is an
 * email harvester with a number pad. This runs on the server, inside an action
 * that already holds the service role, and returns nothing to the browser.
 */
export async function accountForPhone(schoolId: string, phone: string): Promise<string | null> {
  const admin = createAdminClient();
  const digits = phone.replace(/\D/g, '');

  /*
   * ── What this used to read, and why it could not answer ───────────────────
   * Two whole-school reads: every `school_members` row, and every `guardians`
   * row, for each sign-in attempt where somebody typed a number. The school
   * with eight thousand children has ten thousand guardian rows and more
   * members than that, and PostgREST answers with at most 1,000 of either and
   * does not say that it truncated — so past the first thousand, a parent whose
   * row fell outside the answer produced NO address and the sign-in failed
   * before a password was tried. It fails identically to a wrong password.
   *
   * It is the same bug `candidateEmails` below was fixed for, and the fix is the
   * same `phoneLikePattern` superset: `samePhone` is exact equality of digit
   * strings, so a stored number that matches contains exactly those digits in
   * that order with separators anywhere between them. Postgres narrows, the
   * existing `samePhone` check still decides, and the walk is paged rather than
   * silently cut.
   *
   * ── Why the membership list is no longer read whole ───────────────────────
   * It never needed to be. The old filter kept a candidate only when
   * `samePhone(profile.phone)` or the guardian set held them, so every member
   * whose own number does not match was read and then discarded. Asking which
   * of the FEW phone-matching profiles hold a membership here is the same
   * question with the two sides of the join swapped.
   *
   * Still two waves, and the second pair is independent — `missing` is computed
   * from the first wave alone, so the membership test and the guardian-only
   * profile read go out together.
   */
  const digitPattern = phoneLikePattern(digits);

  const [guardians, phoneProfiles] = await Promise.all([
    selectAll<{ profile_id: string | null; phone: string | null }>(
      () =>
        admin
          .from('guardians')
          .select('profile_id, phone')
          .eq('school_id', schoolId)
          .not('profile_id', 'is', null)
          .like('phone', digitPattern),
      /*
       * `id`, not `profile_id`. One profile guards several children, so
       * `profile_id` is not unique on `guardians` — and `selectAll` pages with
       * `range()`, i.e. OFFSET/LIMIT. Paging an OFFSET over a non-unique sort
       * key is the instability `select-all.ts`'s own header warns about: rows
       * silently repeat and others silently vanish, which on a sign-in
       * candidate list means a guardian who cannot be found by their phone
       * number. The default stabiliser is the primary key; take it.
       */
      { label: 'login.schoolGuardiansByPhone' },
    ),
    selectAll<PhoneProfile>(
      () =>
        admin
          .from('profiles')
          .select('id, email, phone')
          .not('phone', 'is', null)
          .like('phone', digitPattern),
      { orderBy: 'id', label: 'login.profilesByPhone' },
    ),
  ]);

  const byGuardianPhone = new Set(
    guardians
      .filter((g) => g.profile_id && samePhone(g.phone, digits))
      .map((g) => g.profile_id as string),
  );

  const phoneProfileById = new Map(phoneProfiles.map((p) => [p.id, p]));
  if (byGuardianPhone.size === 0 && phoneProfileById.size === 0) return null;

  // A number the school typed on a guardian row and never on the profile: that
  // profile is not in the pattern read above, so it is fetched by id.
  const missing = [...byGuardianPhone].filter((id) => !phoneProfileById.has(id));
  const matchedIds = phoneProfiles.filter((p) => samePhone(p.phone, digits)).map((p) => p.id);

  const [memberRows, guardianProfiles] = await Promise.all([
    matchedIds.length
      ? selectAllIn<{ user_id: string }>(
          matchedIds,
          (chunk) =>
            admin
              .from('school_members')
              .select('user_id')
              .eq('school_id', schoolId)
              .eq('is_active', true)
              .in('user_id', chunk),
          { orderBy: 'user_id', label: 'login.membershipOfPhoneMatch' },
        )
      : Promise.resolve([]),
    missing.length
      ? selectAllIn<PhoneProfile>(
          missing,
          (chunk) => admin.from('profiles').select('id, email, phone').in('id', chunk),
          { label: 'login.guardianOnlyProfiles' },
        )
      : Promise.resolve([]),
  ]);

  const memberHere = new Set(memberRows.map((row) => row.user_id));

  /*
   * The same candidate pool the old `in (candidateIds)` read produced, built
   * from the two narrowed reads: a phone-matching profile that holds a
   * membership here, plus anybody in the guardian set whatever their membership
   * (which is what the old `candidateIds` union admitted them on). One entry per
   * id, so `distinct.size === 1` still means exactly one row below.
   */
  const pool = new Map<string, PhoneProfile>();
  for (const id of matchedIds) {
    if (memberHere.has(id)) pool.set(id, phoneProfileById.get(id) as PhoneProfile);
  }
  const guardianProfileById = new Map(guardianProfiles.map((p) => [p.id, p]));
  for (const id of byGuardianPhone) {
    const row = phoneProfileById.get(id) ?? guardianProfileById.get(id);
    if (row) pool.set(id, row);
  }

  const matches = [...pool.values()].filter(
    (p) => p.email && (samePhone(p.phone, digits) || byGuardianPhone.has(p.id)),
  );

  // Exactly one, or nothing. Never a guess.
  const distinct = new Set(matches.map((m) => m.id));
  return distinct.size === 1 ? (matches[0].email as string) : null;
}

/**
 * Every address this identifier could belong to, when no school code narrows it.
 *
 * ── Why the screen stopped asking for a code ───────────────────────────────
 * On a tenant subdomain the address already names the school. On the common
 * address it is a question with an answer the system holds and the person often
 * does not: nobody is issued a second code when a second school adds them, and
 * a parent typing their mobile number has never seen one at all.
 *
 * Without a code, an identifier has to be resolved against the whole platform
 * instead of one tenant, which is three different problems:
 *
 *  - **An email** is already global. Nothing to do.
 *  - **A phone number** belongs to the person, so it is looked up across every
 *    school. Numbers are shared — a family landline, an office number typed as
 *    a fallback — so this returns a LIST and refuses to guess between the
 *    people on it. The password decides, not this function.
 *  - **A bare username** (an employee id, a parent's mobile as minted) becomes
 *    `<slug>@<school-code>.<kind>.local`, a different address at every school.
 *    Without the code the domain is unknown, so every synthetic address whose
 *    local part matches is a candidate.
 *
 * ── Why returning several is safe ──────────────────────────────────────────
 * A candidate is not an admission that an account exists: the caller tries each
 * with the password it was given and stops at the first that works. Nothing
 * about the list reaches the browser, and a wrong password fails identically
 * whether the list held one address or five. The cap exists so a common slug
 * cannot turn one sign-in into fifty auth round trips.
 */
export async function candidateEmails(identifier: string): Promise<string[]> {
  if (identifier.includes('@')) return [identifier.toLowerCase()];

  const admin = createAdminClient();
  const seen = new Set<string>();

  if (looksLikePhone(identifier)) {
    const digits = identifier.replace(/\D/g, '');

    /*
     * Both places a number lives: on the person, and on the guardian row a
     * school typed it into. Most parents only ever have the second.
     *
     * ── Why this is not two plain reads any more ─────────────────────────────
     * It used to ask for EVERY profile with a phone and EVERY guardian row with
     * a profile — the whole platform, every tenant, on the service role — and
     * then pick the matches out in JavaScript. PostgREST answers with at most
     * 1,000 rows and does not say that it truncated.
     *
     * So past a thousand of either, a parent whose row fell outside the answer
     * produced NO candidate address, and the sign-in failed before a password
     * was ever tried. It fails identically to a wrong password, which means the
     * person cannot tell anyone what is wrong and the school cannot reproduce
     * it. A login outage that arrives quietly, grows with the platform, and
     * lands first on the people least able to report it.
     *
     * ── Why a LIKE pattern and not paging ────────────────────────────────────
     * Paging would be correct and unusable: a hundred round trips per sign-in
     * attempt, on the one path that must never be slow.
     *
     * `samePhone` is exact equality of digit strings, so a stored number that
     * matches contains exactly those digits, in that order, with separators
     * anywhere between them. `%9%8%7%…%` therefore matches every row that could
     * possibly match and some that cannot — a SUPERSET, never a subset — and
     * the existing `samePhone` check below still decides. Postgres does the
     * narrowing; Node does the deciding, exactly as before.
     *
     * Verified against the live database before shipping: twelve probe numbers,
     * each resolving to the same profiles as a full scan, reading ONE row
     * instead of every row with a phone on it.
     *
     * `digits` is `identifier.replace(/\D/g, '')`, so the pattern is digits and
     * `%` and can carry nothing else into the filter.
     */
    const digitPattern = `%${digits.split('').join('%')}%`;

    const [profiles, guardians] = await Promise.all([
      selectAll<{ id: string; email: string | null; phone: string | null }>(
        () =>
          admin
            .from('profiles')
            .select('id, email, phone')
            .not('phone', 'is', null)
            .like('phone', digitPattern),
        { orderBy: 'id', label: 'login.profilesByPhone' },
      ),
      selectAll<{ profile_id: string | null; phone: string | null }>(
        () =>
          admin
            .from('guardians')
            .select('profile_id, phone')
            .not('profile_id', 'is', null)
            .like('phone', digitPattern),
        { orderBy: 'profile_id', label: 'login.guardiansByPhone' },
      ),
    ]);

    const byGuardian = new Set(
      guardians
        .filter((guardian) => samePhone(guardian.phone, digits))
        .map((guardian) => guardian.profile_id as string),
    );

    for (const profile of profiles) {
      if (!profile.email) continue;
      if (samePhone(profile.phone, digits) || byGuardian.has(profile.id)) {
        seen.add(profile.email.toLowerCase());
      }
    }

    /*
     * A number that is only ever on a guardian row, never on the profile.
     *
     * Chunked, because the list is every profile on the platform whose guardian
     * row carries exactly these digits — and a placeholder number keyed by many
     * schools makes that list long enough to overflow the `in (…)` filter
     * PostgREST carries in the URL. `selectAllIn` is one request for the
     * realistic case and keeps the same rows when it is not.
     */
    if (byGuardian.size > 0) {
      const linked = await selectAllIn<{ id: string; email: string | null }>(
        Array.from(byGuardian),
        (chunk) => admin.from('profiles').select('id, email').in('id', chunk),
        { label: 'login.guardianOnlyAddresses' },
      );
      for (const profile of linked) {
        if (profile.email) seen.add(profile.email.toLowerCase());
      }
    }
  }

  /*
   * The synthetic addresses, whatever school minted them.
   *
   * ── Why filtered and ordered in SQL ──────────────────────────────────────
   * This read was unordered and the list is cut to MAX_LOGIN_CANDIDATES
   * below. A username several schools share (`admin`, `principal`, `emp001`)
   * therefore produced an arbitrary five — often older or deactivated
   * accounts — and a login a school had JUST created was never tried. It
   * failed as "Incorrect username or password" in the app while the same
   * credentials worked on the school's own web address, where the school
   * code builds the one exact address. Only `.local` rows are read now,
   * newest first.
   */
  const slug = slugify(identifier);
  if (slug) {
    const { data: synthetic } = await admin
      .from('profiles')
      .select('email')
      .ilike('email', `${slug}@%.local`)
      .order('created_at', { ascending: false })
      .limit(50);

    for (const profile of synthetic ?? []) {
      if (profile.email && /\.(staff|student|parent)\.local$/i.test(profile.email)) {
        seen.add(profile.email.toLowerCase());
      }
    }
  }

  return Array.from(seen).slice(0, MAX_LOGIN_CANDIDATES);
}

/**
 * How many addresses one sign-in may try before giving up.
 *
 * Each is a round trip to the auth server, so this is the difference between a
 * shared employee id costing a moment and costing a timeout. Five covers the
 * realistic worst case — the same person known at a handful of schools — and
 * anything past it is a slug so common that the password was never going to be
 * the thing that distinguished them.
 */
const MAX_LOGIN_CANDIDATES = 5;

/**
 * The two sentences a refused password sign-in can show, shared by the web
 * action and the app's route so both say the same thing.
 */
export const NO_ACCOUNT_MESSAGE = 'No account found with that email, username or mobile number.';
export const WRONG_PASSWORD_MESSAGE = 'Incorrect password.';

/**
 * Does any of these sign-in addresses belong to an account?
 *
 * Asked only AFTER every password attempt has failed, to tell "no such
 * account" apart from "wrong password" (a product decision, 2026-12-08: a
 * typo in the email used to read exactly like a wrong password, and nobody
 * could tell which field to fix). The cost of that decision is that the login
 * screen now confirms whether an address has an account.
 *
 * Case-insensitive, because `profiles.email` keeps whatever case it was typed
 * with. LIKE's own wildcards are escaped so `a_b@x.in` cannot match `axb@x.in`.
 * A failed read answers `true` — the safe default is the old wrong-password
 * sentence, never "no account" for somebody who has one.
 */
export async function anyAccountFor(emails: string[]): Promise<boolean> {
  const wanted = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (wanted.length === 0) return false;

  const admin = createAdminClient();
  const answers = await Promise.all(
    wanted.map(async (email) => {
      const { data, error } = await admin
        .from('profiles')
        .select('id')
        .ilike('email', email.replace(/[\\%_]/g, (c) => `\\${c}`))
        .limit(1);
      if (error) return true;
      return (data?.length ?? 0) > 0;
    }),
  );
  return answers.some(Boolean);
}
