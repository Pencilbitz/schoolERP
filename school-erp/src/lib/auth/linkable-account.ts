import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';

/**
 * Finding the person a school is about to re-create.
 *
 * ── The behaviour this replaces ────────────────────────────────────────────
 * Every account-minting flow in this app builds a login address and hands it to
 * `auth.admin.createUser`. When the address is taken it reports "the username is
 * already taken" and stops — which is true, and useless: the reason it is taken
 * is almost always that this is the SAME PERSON, already known to another
 * school, or already a parent at this one. The school is then stuck inventing a
 * second identity for somebody who already has one, which is how one human ends
 * up with three logins and three passwords.
 *
 * Since 0195 there is somewhere better to put them: a membership. So the
 * question at creation time changed from "is this address free?" to "is this
 * somebody we already know?", and this answers the second one.
 *
 * ── What counts as the same person ────────────────────────────────────────
 * Both fields when both are offered: a phone AND an email that agree on one
 * account. Numbers get shared — a family landline, an office number typed as a
 * fallback — and an email alone can be a school's generic address, so either on
 * its own is weaker evidence than a school might assume. When only one is on
 * file, that one decides, because the alternative is never matching at all for
 * the many records that carry a number and nothing else.
 *
 * ── What this deliberately does NOT do ────────────────────────────────────
 * It does not link. It returns a candidate for a human to confirm, because the
 * cost of being wrong is somebody signing in to a stranger's record, and no
 * matching rule on shared contact details is good enough to carry that alone.
 */
export interface LinkableAccount {
  userId: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  /** Already a member of the school being added to — so this is a second role, not a second school. */
  alreadyHere: boolean;
}

/** A profile row as both lookups below read it — only the recognisable fields. */
interface Candidate {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  role: string | null;
}

/** Compare by digits, so `+91 90000 00001` and `9000000001` are one number. */
function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const left = a.replace(/\D/g, '');
  const right = b.replace(/\D/g, '');
  return left.length > 0 && left === right;
}

function sameEmail(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Look for an existing account matching this person's contact details.
 *
 * Runs with the service role on purpose: the whole point is to see accounts
 * belonging to OTHER schools, which RLS correctly hides from the caller. Only
 * the fields needed to let an administrator recognise the person are returned,
 * and only when the match is unambiguous — several candidates means the answer
 * is "ask a human", not "pick one", so it returns null exactly as no-match does.
 *
 * Synthetic addresses (`*.staff.local`, `*.student.local`, `*.parent.local`)
 * are never matched on: they are minted per school from a username, so two
 * schools issuing the same employee id would look like one person.
 */
export async function findLinkableAccount(
  schoolId: string,
  contact: { phone?: string | null; email?: string | null },
): Promise<LinkableAccount | null> {
  const phone = contact.phone?.trim() || null;
  const email = contact.email?.trim() || null;
  if (!phone && !email) return null;

  const admin = createAdminClient();

  /*
   * Paged rather than read raw. `email` is an account's login address and is
   * unique, but `phone` is not: a family landline sits on both parents, and a
   * number keyed as a placeholder by many schools can sit on a great many
   * accounts. PostgREST would answer with the first 1,000 of those and say
   * nothing, and the synthetic-address filter below runs AFTER the cut — so a
   * real account could be dropped and a lone survivor promoted to "this is the
   * same person". One request in every ordinary case, same rows.
   */
  const candidates = await selectAll<Candidate>(
    () =>
      admin
        .from('profiles')
        .select('id, full_name, email, phone, role')
        .or(
          [phone ? `phone.eq.${phone}` : null, email ? `email.eq.${email}` : null]
            .filter(Boolean)
            .join(','),
        ),
    { label: 'linkable.candidatesByContact' },
  );

  const real = candidates.filter(
    (c) => c.email && !/\.(staff|student|parent)\.local$/i.test(c.email),
  );

  const matches = real.filter((c) => {
    const phoneAgrees = samePhone(c.phone, phone);
    const emailAgrees = sameEmail(c.email, email);
    // Both offered → both must agree. Only one offered → that one decides.
    return phone && email ? phoneAgrees && emailAgrees : phoneAgrees || emailAgrees;
  });

  if (matches.length !== 1) return null;
  const found = matches[0];

  const { data: membership } = await admin
    .from('school_members')
    .select('id')
    .eq('user_id', found.id)
    .eq('school_id', schoolId)
    .maybeSingle();

  return {
    userId: found.id,
    fullName: found.full_name,
    email: found.email,
    phone: found.phone,
    alreadyHere: Boolean(membership),
  };
}

/**
 * The same answer for many people, in two reads instead of two per person.
 *
 * ── Why a prefetch and not a loop ──────────────────────────────────────────
 * Minting logins is a BULK act: an office does a whole class of parents, or
 * every member of staff, in one click. `findLinkableAccount` is two round trips
 * — the candidate profiles, then "is this account already a member here" — so
 * five hundred parents was a thousand round trips before the first password
 * existed (SCALE-PLAN.md SESSION K).
 *
 * ── Why the rules are not restated here ────────────────────────────────────
 * The filtering below is the same code the single-person version runs, applied
 * to a pool that is a superset of what that version's own query would have
 * returned. A profile can only match a person whose exact phone or email it
 * carries, so widening the query cannot widen anybody's candidate list — and
 * "several candidates means ask a human" still answers null, exactly as before.
 *
 * The `in (…)` lists are kept short by `selectAllIn`, which is also what pages
 * past PostgREST's 1,000-row answer — see the note at the reads themselves.
 */
export interface LinkableLookup {
  for(contact: { phone?: string | null; email?: string | null }): LinkableAccount | null;
}

export async function prefetchLinkableAccounts(
  schoolId: string,
  contacts: { phone?: string | null; email?: string | null }[],
): Promise<LinkableLookup> {
  const admin = createAdminClient();

  const phones = [...new Set(contacts.map((c) => c.phone?.trim()).filter(Boolean) as string[])];
  const emails = [...new Set(contacts.map((c) => c.email?.trim()).filter(Boolean) as string[])];

  /*
   * Both walks through `selectAllIn`, which is the chunking this function used
   * to hand-roll at 100 ids plus the paging it did not have.
   *
   * The chunking is the same decision for the same reason — a few hundred
   * numbers in one query string is the proxy refusal a challan run for two
   * thousand children met — and the constant now comes from `IN_CHUNK` beside
   * the pager rather than being chosen again here. What is new is the far side:
   * a chunk of 200 shared numbers can match more than 1,000 profiles, and the
   * truncated answer would have made this lookup quietly stop recognising
   * people. Rows and order are unchanged: the pool is de-duplicated by id below
   * and `for()` decides on exact contact equality, never on position.
   */
  const COLUMNS = 'id, full_name, email, phone, role';

  const [byPhone, byEmail] = await Promise.all([
    selectAllIn<Candidate>(
      phones,
      (part) => admin.from('profiles').select(COLUMNS).in('phone', part),
      { label: 'linkable.poolByPhone' },
    ),
    selectAllIn<Candidate>(
      emails,
      (part) => admin.from('profiles').select(COLUMNS).in('email', part),
      { label: 'linkable.poolByEmail' },
    ),
  ]);

  const real = [...byPhone, ...byEmail]
    .filter((c) => c.email && !/\.(staff|student|parent)\.local$/i.test(c.email))
    .filter((c, i, all) => all.findIndex((other) => other.id === c.id) === i);

  // Who among them is already a member here — one read for the whole pool.
  const here = new Set<string>();
  if (real.length > 0) {
    const rows = await selectAllIn<{ user_id: string }>(
      real.map((c) => c.id),
      (part) =>
        admin
          .from('school_members')
          .select('user_id')
          .eq('school_id', schoolId)
          .in('user_id', part),
      { orderBy: 'user_id', label: 'linkable.membershipHere' },
    );
    for (const row of rows) here.add(row.user_id);
  }

  return {
    for(contact) {
      const phone = contact.phone?.trim() || null;
      const email = contact.email?.trim() || null;
      if (!phone && !email) return null;

      const matches = real.filter((c) => {
        const phoneAgrees = samePhone(c.phone, phone);
        const emailAgrees = sameEmail(c.email, email);
        // Both offered → both must agree. Only one offered → that one decides.
        return phone && email ? phoneAgrees && emailAgrees : phoneAgrees || emailAgrees;
      });

      if (matches.length !== 1) return null;
      const found = matches[0];

      return {
        userId: found.id,
        fullName: found.full_name,
        email: found.email,
        phone: found.phone,
        alreadyHere: here.has(found.id),
      };
    },
  };
}

/**
 * Give an existing account a place in this school.
 *
 * No password, because the account already has one — that is the entire point,
 * and asking for a new one would either overwrite a credential the person is
 * still using elsewhere or mint a second one they never asked for. The row that
 * makes them a member of this school is all that is missing.
 */
export async function linkAccountToSchool(
  userId: string,
  schoolId: string,
  roleId: string | null,
  coarseRole: 'admin' | 'staff' | 'parent',
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminClient();

  const { data: member, error: memberError } = await admin
    .from('school_members')
    .upsert(
      { user_id: userId, school_id: schoolId, coarse_role: coarseRole },
      { onConflict: 'user_id,school_id' },
    )
    .select('id')
    .single();

  if (memberError || !member) {
    return { ok: false, error: memberError?.message ?? 'Could not add them to this school.' };
  }

  if (roleId) {
    const { error: roleError } = await admin
      .from('school_member_roles')
      .upsert({ member_id: member.id, role_id: roleId }, { onConflict: 'member_id,role_id' });

    // A role belonging to another school is refused by 0195's trigger. That is
    // a mis-configured caller rather than a reason to leave the person without
    // a membership, so the membership stands and the role is reported.
    if (roleError) return { ok: false, error: roleError.message };
  }

  return { ok: true };
}
