import 'server-only';

import { otpEmailAddress } from '@/features/accounts/schema';
import {
  isSyntheticAddress,
  maskEmail,
  phoneLikePattern,
  samePhone,
  type ParsedIdentifier,
} from '@/lib/auth/identifier';
import { hashResetSecret } from '@/lib/auth/reset-code';
import { slugify } from '@/lib/format';
import type { createAdminClient } from '@/lib/supabase/server';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';

/**
 * Who a one-time code is for, and the one address it may go to (2026-12-18).
 *
 * Codes went by SMS to a typed mobile number and by mail to a typed address.
 * SMS is withdrawn, so every code — a sign-in code, a reset code, a resend —
 * now goes to the email address on the person's OWN record, whatever they
 * typed to name themselves. This module answers both halves of that:
 *
 *  1. Which logins does the typed identifier name? The same answer password
 *     sign-in gives: an address, a mobile number (on the profile or on a
 *     guardian row), or a username — an employee number, an admission-number
 *     login, a parent's number as minted — which is the local part of a
 *     synthetic `.staff.local` / `.student.local` / `.parent.local` address.
 *     An address typed off a staff, guardian or student row finds the login
 *     that row is linked to as well.
 *
 *  2. Where can a code for that login go? `emailOnRecord` — the first real
 *     address on the profile, then the staff row, then the guardian row, then
 *     (for a login no guardian row claims) the student's own row.
 *
 * Sending a code to the login's own address is safe whichever identifier was
 * typed: only that mailbox's owner can read it. That is why a username, which
 * could not receive anything before, can ask for a code now.
 */

type Admin = ReturnType<typeof createAdminClient>;

export interface CodeAccount {
  userId: string;
  /** The login address, as stored — a synthetic `.local` one for most accounts. */
  email: string | null;
  phone: string | null;
  isActive: boolean;
  /** Where a code for this login goes, or null when the record holds no address. */
  deliverTo: string | null;
}

/** Every address the records linked to one login carry, before any is chosen. */
export interface RecordEmails {
  profile: string | null;
  staff: (string | null)[];
  guardian: (string | null)[];
  student: (string | null)[];
}

function firstReal(addresses: (string | null)[]): string | null {
  for (const address of addresses) {
    const real = otpEmailAddress(address);
    if (real) return real;
  }
  return null;
}

/**
 * The one address a code for this login may go to.
 *
 * In order: the profile's own address, the staff row's, the guardian row's.
 * A synthetic `.local` address is never one — mail to it goes nowhere.
 *
 * The student's own row counts only for a login that no guardian or staff row
 * claims — the family logins `activateStudentAccounts` links from
 * `students.profile_id` and nowhere else. A parent's login is often linked from
 * the child's row too, and the child's address is not the parent's: a parent
 * with no address of their own gets no code rather than one sent to their child.
 */
export function emailOnRecord(record: RecordEmails): string | null {
  return (
    otpEmailAddress(record.profile) ??
    firstReal(record.staff) ??
    firstReal(record.guardian) ??
    (record.staff.length === 0 && record.guardian.length === 0 ? firstReal(record.student) : null)
  );
}

/**
 * The address shown for an identifier that matched nobody.
 *
 * A real login answers "we sent a code to ra•••••@gmail.com". If a stranger's
 * number answered anything else, the screen would tell anyone working through a
 * range of numbers which belong to a family at a school — the list the void
 * challenge in `openAuthChallenge` exists to keep closed. So a number or
 * username that matches nobody is shown an address in the same shape: masked,
 * a common provider's domain, and the same one every time that identifier is
 * typed. Keyed with the reset pepper, so it cannot be predicted from outside.
 *
 * A real address typed that matches nobody is simply shown masked, exactly as a
 * login whose own address it is would be.
 */
const DECOY_DOMAINS = [
  'gmail.com',
  'gmail.com',
  'gmail.com',
  'gmail.com',
  'gmail.com',
  'gmail.com',
  'yahoo.com',
  'yahoo.co.in',
  'outlook.com',
  'hotmail.com',
  'rediffmail.com',
];

export function unmatchedHint(identifier: ParsedIdentifier): string {
  if (identifier.kind === 'email' && !isSyntheticAddress(identifier.value)) {
    return maskEmail(identifier.value);
  }

  const digest = hashResetSecret('unmatched-code-destination', identifier.value.toLowerCase());
  const byte = (at: number) => parseInt(digest.slice(at * 2, at * 2 + 2), 16);
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const length = 6 + (byte(2) % 9);
  const local = `${letters[byte(0) % 26]}${letters[byte(1) % 26]}${'x'.repeat(length - 2)}`;
  return maskEmail(`${local}@${DECOY_DOMAINS[byte(3) % DECOY_DOMAINS.length]}`);
}

/* -------------------------------------------------------------------------- */
/* Reading the records                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The reads `findCodeAccounts` needs, behind one seam so the rule can be
 * proved without a database (`scripts/test/unit/password-reset.test.ts`).
 */
export interface RecipientLookup {
  /** Logins whose own address is exactly this one (lower-cased). */
  idsByLoginEmail(email: string): Promise<string[]>;
  /** Logins whose staff, guardian or student row carries exactly this address. */
  idsByRecordEmail(email: string): Promise<string[]>;
  /** Logins whose profile, or a guardian row linked to them, carries these digits. */
  idsByPhone(digits: string): Promise<string[]>;
  /**
   * Logins whose synthetic address has this local part: at the given school's
   * code only, or — with no school — at any school.
   */
  idsBySyntheticName(slug: string, schoolId: string | null): Promise<string[]>;
  profiles(
    ids: string[],
  ): Promise<{ id: string; email: string | null; phone: string | null; is_active: boolean }[]>;
  /** The staff, guardian and student rows linked to these logins. */
  linkedRows(ids: string[]): Promise<{
    staff: { profile_id: string; email: string | null }[];
    guardians: { profile_id: string; email: string | null }[];
    students: { profile_id: string; email: string | null }[];
  }>;
}

/**
 * Every login the typed identifier names, each with the address a code for it
 * would go to. Not filtered to a school and not narrowed to one: the caller
 * does both, as it always has.
 *
 * `schoolId` is the school the address names (a subdomain, or the chooser's
 * answer). It only changes how a username is read: at one school it is that
 * school's three synthetic addresses, exactly as the password form builds them.
 */
export async function findCodeAccounts(
  lookup: RecipientLookup,
  identifier: ParsedIdentifier,
  schoolId: string | null,
): Promise<CodeAccount[]> {
  let ids: string[] = [];

  if (identifier.kind === 'email') {
    const [byLogin, byRecord] = await Promise.all([
      lookup.idsByLoginEmail(identifier.value),
      isSyntheticAddress(identifier.value)
        ? Promise.resolve([])
        : lookup.idsByRecordEmail(identifier.value),
    ]);
    ids = [...byLogin, ...byRecord];
  } else {
    // A number is also a username: a parent or staff login keyed by mobile is
    // `<number>@<code>.parent.local`, which is how password sign-in finds it.
    const slug = slugify(identifier.value);
    const [byPhone, bySynthetic] = await Promise.all([
      identifier.kind === 'phone' ? lookup.idsByPhone(identifier.value) : Promise.resolve([]),
      slug ? lookup.idsBySyntheticName(slug, schoolId) : Promise.resolve([]),
    ]);
    ids = [...byPhone, ...bySynthetic];
  }

  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return [];

  const [profiles, linked] = await Promise.all([
    lookup.profiles(unique),
    lookup.linkedRows(unique),
  ]);

  const emailsOf = (rows: { profile_id: string; email: string | null }[], id: string) =>
    rows.filter((row) => row.profile_id === id).map((row) => row.email);

  return profiles.map((profile) => ({
    userId: profile.id,
    email: profile.email,
    phone: profile.phone,
    isActive: profile.is_active,
    deliverTo: emailOnRecord({
      profile: profile.email,
      staff: emailsOf(linked.staff, profile.id),
      guardian: emailsOf(linked.guardians, profile.id),
      student: emailsOf(linked.students, profile.id),
    }),
  }));
}

/** The address a code for this one login goes to. For a resend. */
export async function deliverableEmail(
  lookup: RecipientLookup,
  userId: string,
): Promise<string | null> {
  const [profiles, linked] = await Promise.all([
    lookup.profiles([userId]),
    lookup.linkedRows([userId]),
  ]);
  const profile = profiles[0];
  if (!profile) return null;
  return emailOnRecord({
    profile: profile.email,
    staff: linked.staff.map((row) => row.email),
    guardian: linked.guardians.map((row) => row.email),
    student: linked.students.map((row) => row.email),
  });
}

/* -------------------------------------------------------------------------- */
/* The database behind it                                                     */
/* -------------------------------------------------------------------------- */

/** `_` and `%` are wildcards to `ilike`; an address may contain the first. */
function exactLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function supabaseRecipientLookup(admin: Admin): RecipientLookup {
  return {
    async idsByLoginEmail(email) {
      const { data } = await admin
        .from('profiles')
        .select('id, email')
        .ilike('email', exactLike(email))
        .limit(10);
      return (data ?? []).filter((row) => row.email?.toLowerCase() === email).map((row) => row.id);
    },

    async idsByRecordEmail(email) {
      const pattern = exactLike(email);
      const [staff, guardians, students] = await Promise.all([
        admin
          .from('staff')
          .select('profile_id, email')
          .not('profile_id', 'is', null)
          .ilike('email', pattern)
          .limit(20),
        admin
          .from('guardians')
          .select('profile_id, email')
          .not('profile_id', 'is', null)
          .ilike('email', pattern)
          .limit(20),
        admin
          .from('students')
          .select('profile_id, email')
          .not('profile_id', 'is', null)
          .ilike('email', pattern)
          .limit(20),
      ]);
      return [...(staff.data ?? []), ...(guardians.data ?? []), ...(students.data ?? [])]
        .filter((row) => row.profile_id && row.email?.toLowerCase() === email)
        .map((row) => row.profile_id as string);
    },

    /*
     * Both places a number lives — on the profile, and on the guardian row a
     * school typed it into — read with the `phoneLikePattern` superset and
     * decided by `samePhone`, as `candidateEmails` does and for its reasons.
     */
    async idsByPhone(digits) {
      const pattern = phoneLikePattern(digits);
      const [profiles, guardians] = await Promise.all([
        selectAll<{ id: string; phone: string | null }>(
          () => admin.from('profiles').select('id, phone').not('phone', 'is', null).like('phone', pattern),
          { orderBy: 'id', label: 'authCode.profilesByPhone' },
        ),
        selectAll<{ id: string; profile_id: string | null; phone: string | null }>(
          () =>
            admin
              .from('guardians')
              .select('id, profile_id, phone')
              .not('profile_id', 'is', null)
              .like('phone', pattern),
          { label: 'authCode.guardiansByPhone' },
        ),
      ]);
      return [
        ...profiles.filter((row) => samePhone(row.phone, digits)).map((row) => row.id),
        ...guardians
          .filter((row) => row.profile_id && samePhone(row.phone, digits))
          .map((row) => row.profile_id as string),
      ];
    },

    async idsBySyntheticName(slug, schoolId) {
      if (schoolId) {
        const { data: school } = await admin
          .from('schools')
          .select('code')
          .eq('id', schoolId)
          .maybeSingle();
        const codeSlug = slugify(school?.code ?? '');
        if (!codeSlug) return [];
        const { data } = await admin
          .from('profiles')
          .select('id')
          .in(
            'email',
            ['staff', 'student', 'parent'].map((kind) => `${slug}@${codeSlug}.${kind}.local`),
          );
        return (data ?? []).map((row) => row.id);
      }

      // `slug` is `[a-z0-9]` only, so it carries no wildcard into the pattern.
      const { data } = await admin
        .from('profiles')
        .select('id, email')
        .ilike('email', `${slug}@%.local`)
        .order('created_at', { ascending: false })
        .limit(50);
      return (data ?? [])
        .filter((row) => isSyntheticAddress(row.email) && row.email?.toLowerCase().startsWith(`${slug}@`))
        .map((row) => row.id);
    },

    async profiles(ids) {
      return selectAllIn<{ id: string; email: string | null; phone: string | null; is_active: boolean }>(
        ids,
        (chunk) => admin.from('profiles').select('id, email, phone, is_active').in('id', chunk),
        { label: 'authCode.profiles' },
      );
    },

    async linkedRows(ids) {
      type Linked = { id: string; profile_id: string | null; email: string | null };
      const [staff, guardians, students] = await Promise.all([
        selectAllIn<Linked>(
          ids,
          (chunk) =>
            admin
              .from('staff')
              .select('id, profile_id, email')
              .in('profile_id', chunk)
              .order('created_at', { ascending: true }),
          { label: 'authCode.staffEmails' },
        ),
        selectAllIn<Linked>(
          ids,
          (chunk) =>
            admin
              .from('guardians')
              .select('id, profile_id, email')
              .in('profile_id', chunk)
              .order('created_at', { ascending: true }),
          { label: 'authCode.guardianEmails' },
        ),
        selectAllIn<Linked>(
          ids,
          (chunk) =>
            admin
              .from('students')
              .select('id, profile_id, email')
              .in('profile_id', chunk)
              .order('created_at', { ascending: true }),
          { label: 'authCode.studentEmails' },
        ),
      ]);
      const linked = (rows: { profile_id: string | null; email: string | null }[]) =>
        rows
          .filter((row) => row.profile_id)
          .map((row) => ({ profile_id: row.profile_id as string, email: row.email }));
      return { staff: linked(staff), guardians: linked(guardians), students: linked(students) };
    },
  };
}
