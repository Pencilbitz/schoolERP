'use server';

import { randomInt } from 'node:crypto';

import { revalidatePath } from 'next/cache';

import { describeError, fail, failed, invalid, ok, type ActionResult, refusal } from '@/lib/actions/result';
import { linkAccountToSchool, prefetchLinkableAccounts } from '@/lib/auth/linkable-account';
import { activateUrl, loginUrl } from '@/lib/auth/activate-url';
import { sendSetPasswordCode } from '@/lib/auth/auth-challenge';
import { storeIssuedPasswords } from '@/lib/auth/issued-password';
import { sendLoginNotice } from '@/features/accounts/login-notice';
import { setAccountPasswordSchema, setLoginsEnabledSchema } from '@/features/accounts/schema';
import { requirePage } from '@/lib/auth/session';
import { likeOperand } from '@/lib/db/filter-text';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { sendEmail, sendSms } from '@/lib/messaging/send';
import { slugify } from '@/lib/format';
import {
  activateGuardianAccountsSchema,
  guardianSchema,
  linkChildSchema,
  resendCredentialsSchema,
  syncGuardiansSchema,
  type PasswordMode,
  type UsernameSource,
} from '@/features/parents/schema';
import {
  PARENT_LOGIN_PURPOSE,
  PARENT_LOGIN_TEMPLATE_KEY,
  PARENT_RESET_PURPOSE,
  PARENT_RESET_TEMPLATE_KEY,
  parentLoginEmailBody,
  parentLoginEmailSubject,
  parentLoginSms,
  parentResetEmailBody,
  parentResetEmailSubject,
  parentResetSms,
} from '@/features/parents/sms-template';

const PATHS = ['/settings/accounts', '/students'];

function revalidate() {
  for (const path of PATHS) revalidatePath(path);
}

/* -------------------------------------------------------------------------- */
/* Passwords                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * A password a parent can read off an SMS and type on a phone keypad.
 *
 * ── Why not a random base64 string ─────────────────────────────────────────
 * Because it has to survive being read aloud down a bad phone line by somebody
 * who did not write it down. So: no `0`/`O`, no `1`/`l`/`I`, no punctuation, and
 * a shape — four letters, four digits — that a person can hold in their head
 * long enough to type it. `randomInt` is the CSPRNG rather than `Math.random`,
 * which is not one and would make every password in a batch predictable from
 * any other.
 *
 * Ten letters and eight digits over that shape is about 10^7.2 — weak against
 * an offline attack on a stolen hash, which is not the threat here: this is a
 * FIRST password, delivered out of band, on an account the parent is told to
 * change. Supabase rate-limits online guessing and the account holds one
 * family's attendance register.
 */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';

function generatePassword(): string {
  let out = '';
  for (let i = 0; i < 4; i += 1) out += LETTERS[randomInt(LETTERS.length)];
  for (let i = 0; i < 4; i += 1) out += DIGITS[randomInt(DIGITS.length)];
  return out;
}

function passwordFor(mode: PasswordMode, shared: string): string {
  return mode === 'shared' ? shared : generatePassword();
}

/* -------------------------------------------------------------------------- */
/* The directory                                                              */
/* -------------------------------------------------------------------------- */

export interface SyncSummary {
  guardiansCreated: number;
  linksCreated: number;
  studentsSkipped: number;
  fathersCreated: number;
  mothersCreated: number;
  wardsCreated: number;
  /** Households whose second parent shares the first one's mobile number. */
  phonesShared: number;
}

/**
 * Turn the roll into a parent list — a father, a mother and a guardian at a
 * time.
 *
 * The school has already typed these adults in, once per child, at admission:
 * the father's name and mobile, the mother's, and the guardian's. This groups
 * those numbers, so a family with three children becomes one parent per adult
 * with three links each, rather than nine parents who cannot see one another's
 * child.
 *
 * The grouping happens in the database (0316, replacing 0133 §7) rather than
 * here because it needs the WHOLE roll in one statement: a caller whose scope
 * narrows `students` to their own sections would silently produce a parent list
 * with half the siblings missing, and nothing would look wrong.
 *
 * `relations` is the caller's, not a constant, because schools disagree about
 * where they put the number — see `syncGuardiansSchema`.
 */
export async function syncGuardiansFromRoll(input?: unknown): Promise<ActionResult<SyncSummary>> {
  const parsed = syncGuardiansSchema.safeParse(input ?? {});
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('sync_guardians_from_students', {
      p_school_id: session.schoolId,
      p_relations: parsed.data.relations,
    });
    if (error) return failed(error, { action: 'syncGuardiansFromRoll' });

    const row = data?.[0];
    revalidate();
    return ok({
      guardiansCreated: row?.guardians_created ?? 0,
      linksCreated: row?.links_created ?? 0,
      studentsSkipped: row?.students_skipped ?? 0,
      fathersCreated: row?.fathers_created ?? 0,
      mothersCreated: row?.mothers_created ?? 0,
      wardsCreated: row?.wards_created ?? 0,
      phonesShared: row?.phones_shared ?? 0,
    });
  } catch (error) {
    return failed(error, { action: 'syncGuardiansFromRoll' });
  }
}

export async function createGuardian(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = guardianSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('guardians')
      .insert({
        school_id: session.schoolId,
        full_name: parsed.data.full_name,
        phone: parsed.data.phone,
        email: parsed.data.email || null,
        relation: parsed.data.relation,
        notes: parsed.data.notes || null,
        is_active: parsed.data.is_active,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      return fail(
        error.code === '23505'
          ? `A parent with the number ${parsed.data.phone} is already on the list.`
          : describeError(error),
      );
    }

    revalidate();
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'createGuardian' });
  }
}

export async function updateGuardian(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = guardianSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('accounts', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('guardians')
      .update({
        full_name: parsed.data.full_name,
        phone: parsed.data.phone,
        email: parsed.data.email || null,
        relation: parsed.data.relation,
        notes: parsed.data.notes || null,
        is_active: parsed.data.is_active,
      })
      .eq('id', id);

    if (error) {
      return fail(
        error.code === '23505'
          ? `Another parent already holds the number ${parsed.data.phone}.`
          : describeError(error),
      );
    }

    revalidate();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateGuardian' });
  }
}

/**
 * Remove a parent from the directory.
 *
 * The auth user goes with it. A `guardians` row without its login would leave an
 * account that can still sign in and, because `guardian_student_ids()` finds no
 * links, sees a portal with nothing in it and no way to understand why.
 */
export async function deleteGuardian(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can remove parent accounts.');
    }

    const supabase = await createClient();
    const { data: guardian } = await supabase
      .from('guardians')
      .select('id, profile_id')
      .eq('id', id)
      .maybeSingle();

    if (!guardian) return fail('That parent is no longer on the list.');

    const { error } = await supabase.from('guardians').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteGuardian' });

    /**
     * Removing a parent from THIS school is not the same as deleting them.
     *
     * This used to delete the auth user outright whenever the guardian row
     * carried a `profile_id`. That was true to the old model, where a profile
     * belonged to one school and so this row was the only thing the login was
     * for. Since 0222 the same person can be a guardian at two schools with one
     * login — and deleting them here would sign them out of a school this
     * administrator has no authority over, and take the other school's portal
     * with it.
     *
     * So the membership goes, and the account goes only when nothing is left
     * holding it: no other guardian row, no membership anywhere else. The
     * ordinary single-school case still ends with the account deleted, exactly
     * as before.
     */
    if (guardian.profile_id) {
      const admin = createAdminClient();

      await admin
        .from('school_members')
        .delete()
        .eq('user_id', guardian.profile_id)
        .eq('school_id', session.schoolId);

      const [{ count: otherGuardianRows }, { count: otherMemberships }] = await Promise.all([
        admin
          .from('guardians')
          .select('id', { count: 'exact', head: true })
          .eq('profile_id', guardian.profile_id),
        admin
          .from('school_members')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', guardian.profile_id),
      ]);

      if ((otherGuardianRows ?? 0) === 0 && (otherMemberships ?? 0) === 0) {
        await admin.auth.admin.deleteUser(guardian.profile_id);
      }
    }

    revalidate();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteGuardian' });
  }
}

export async function linkChild(input: unknown): Promise<ActionResult<null>> {
  const parsed = linkChildSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('guardian_students').insert({
      school_id: session.schoolId,
      guardian_id: parsed.data.guardianId,
      student_id: parsed.data.studentId,
      relation: parsed.data.relation,
      is_primary: parsed.data.is_primary,
      created_by: session.userId,
    });

    if (error) {
      return refusal(error,
        error.code === '23505'
          ? 'That child is already linked to this parent.'
          : describeError(error),
        { action: 'linkChild' },
      );
    }

    revalidate();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'linkChild' });
  }
}

export async function unlinkChild(
  guardianId: string,
  studentId: string,
): Promise<ActionResult<null>> {
  try {
    await requirePage('accounts', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('guardian_students')
      .delete()
      .eq('guardian_id', guardianId)
      .eq('student_id', studentId);

    if (error) return failed(error, { action: 'unlinkChild' });

    revalidate();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'unlinkChild' });
  }
}

/** A child the "Add a child" search offers. */
export type LinkableStudent = {
  id: string;
  name: string;
  class_label: string;
  admission_no: string | null;
};

/**
 * Students on the roll whose name or admission number matches `query`.
 *
 * The parent desk used to receive the whole roll with the page and draw the
 * first two hundred of it in a drop-down — so in a school of two thousand, the
 * child a parent belonged to was usually not in the list at all, and every
 * family paid for the rest in the page weight. This asks for twenty at a time.
 *
 * Same rows the page names children from: on the roll, and not a promoted
 * copy (a promoted child has a row in two years, and offering both is offering
 * the same child twice).
 */
export async function searchStudentsToLink(
  query: string,
): Promise<ActionResult<LinkableStudent[]>> {
  // Outside the try: a redirect from here is the session ending, and must
  // reach the router rather than be reported as a failed search.
  const session = await requirePage('accounts', 'edit');
  const trimmed = query.trim();
  if (trimmed.length < 2) return ok([]);

  try {
    const supabase = await createClient();
    const like = likeOperand(trimmed);
    const { data, error } = await supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('school_id', session.schoolId)
      .eq('status', 'active')
      .eq('promoted', false)
      .or(`first_name.ilike.${like},last_name.ilike.${like},admission_no.ilike.${like}`)
      .order('first_name')
      .order('id')
      .limit(20);

    if (error) return failed(error, { action: 'searchStudentsToLink' });

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        name: [row.first_name, row.last_name].filter(Boolean).join(' '),
        class_label: [row.class_name, row.section].filter(Boolean).join(' · '),
        admission_no: row.admission_no,
      })),
    );
  } catch (error) {
    return failed(error, { action: 'searchStudentsToLink' });
  }
}

/* -------------------------------------------------------------------------- */
/* Logins                                                                     */
/* -------------------------------------------------------------------------- */

export interface GuardianCredentialResult {
  guardianId: string;
  name: string;
  phone: string;
  ok: boolean;
  username?: string;
  /**
   * The password just issued, for the administrator who ran the batch.
   *
   * Since 0639 it is also kept sealed in `issued_passwords`, so an administrator
   * can reveal it again on the accounts screen until the parent changes it. The
   * results table is still the fallback delivery channel: a school with no SMS
   * gateway configured gets a list it can print and hand out, which is why the
   * batch does not refuse to run when sending is switched off.
   */
  password?: string;
  smsStatus?: 'sent' | 'failed' | 'skipped';
  smsDetail?: string;
  /**
   * Email is reported separately, and it is not a duplicate of the SMS line.
   *
   * The two gateways are configured separately and fail separately: a school
   * whose DLT registration lapsed still gets every credential into an inbox,
   * and the office needs to know that before it starts telephoning four hundred
   * families. One combined "delivered" would hide exactly that.
   */
  emailStatus?: 'sent' | 'failed' | 'skipped';
  emailDetail?: string;
  /** The app notification (bell + push), when it was asked for. */
  pushStatus?: 'sent' | 'failed' | 'skipped';
  pushDetail?: string;
  /** They will be asked to choose their own password at the next sign-in. */
  mustChange?: boolean;
  error?: string;
  /**
   * An account this parent appears to already have — at another school, or as
   * staff at this one.
   *
   * Present only on the first pass, and only when nothing was created for them:
   * it is a question for the administrator, not an outcome. Answering it means
   * re-submitting with this `guardianId` in `confirmLinkIds`.
   */
  linkCandidate?: {
    fullName: string | null;
    email: string | null;
    /** True when they are already in THIS school — so this adds a role, not a school. */
    alreadyHere: boolean;
  };
  /** Set when this run linked them to an existing account rather than creating one. */
  linked?: boolean;
  /**
   * Set when they were sent an OTP to choose their own password (`otp` mode).
   * There is no `password` on such a row: nobody but them will ever know it.
   */
  otp?: boolean;
}

/**
 * Bulk-create parent portal logins, and text the credentials out.
 *
 * ── The username is the parent's mobile number ─────────────────────────────
 * `{phone}@{school-code}.parent.local`. The synthetic domain is the same device
 * `activateStaffAccounts` (`.staff.local`) and `activateStudentAccounts`
 * (`.student.local`) use: Supabase requires an email, most parents will never
 * type one at this school, and inventing one per family creates an address that
 * cannot receive the password reset it looks like it can.
 *
 * `signIn` tries the three domains in turn for a bare username, so a family
 * types the school code, their mobile number and their password — the same
 * contract as staff, and the same three fields on the same login screen.
 *
 * ── Why one failure does not stop the batch ────────────────────────────────
 * Four hundred parents where the ninth has a number another parent already
 * holds must produce three hundred and ninety-nine logins and one line saying
 * what happened to the ninth. Every parent gets a row in the result either way,
 * which is what makes "who did not get theirs" a list rather than a shrug.
 */
export async function activateGuardianAccounts(
  input: unknown,
): Promise<ActionResult<{ activated: number; results: GuardianCredentialResult[] }>> {
  const parsed = activateGuardianAccountsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can create parent logins.');
    }

    const supabase = await createClient();
    const admin = createAdminClient();

    const codeSlug = slugify(session.school?.code ?? '');
    if (!codeSlug) return fail('This school has no code configured.');

    // Read through the tenant client so RLS confirms these rows are ours.
    const { data: guardians, error } = await supabase
      .from('guardians')
      .select('id, full_name, phone, email, relation, login_enabled, profile_id, is_active')
      .in('id', parsed.data.guardianIds);

    if (error) return failed(error, { action: 'activateGuardianAccounts' });

    // Whose children each of them is being given a login for. One read for the
    // batch, not one per parent: the message names them — a parent who opens
    // one that does not mention their own child assumes it is a scam — and the
    // `admission` username source is built from the primary child's number.
    const children = await loadChildren(supabase, parsed.data.guardianIds);

    // The role every parent login gets. Resolved once: it is the same row for
    // the whole batch, and `ensure_parent_role` is idempotent but not free.
    const parentRoleId = await resolveParentRoleId(supabase, session.schoolId);

    // Parents the administrator already agreed to link — see `confirmLinkIds`.
    const confirmed = new Set(parsed.data.confirmLinkIds ?? []);

    // The sign-in page the message points at. Once per batch: it is read off
    // this request's host, which is the school's own address.
    const link = await loginUrl();

    /*
     * Every "does this person already have an account elsewhere" answer, in two
     * reads for the whole batch rather than two per parent. Same rules, same
     * refusals — see `prefetchLinkableAccounts`. Five hundred parents was a
     * thousand round trips before the first password existed.
     */
    const linkable = await prefetchLinkableAccounts(
      session.schoolId,
      (guardians ?? []).map((guardian) => ({ phone: guardian.phone, email: guardian.email })),
    );

    const results: GuardianCredentialResult[] = [];

    for (const guardian of guardians ?? []) {
      const base = {
        guardianId: guardian.id,
        name: guardian.full_name,
        phone: guardian.phone,
      };

      if (guardian.login_enabled && guardian.profile_id) {
        results.push({ ...base, ok: false, error: 'Already has a login' });
        continue;
      }

      if (!guardian.is_active) {
        results.push({ ...base, ok: false, error: 'This parent is marked inactive' });
        continue;
      }

      const resolved = resolveUsername(
        parsed.data.usernameSource,
        guardian,
        children.get(guardian.id)?.admissionNo ?? null,
        codeSlug,
      );

      if ('error' in resolved) {
        results.push({ ...base, ok: false, error: resolved.error });
        continue;
      }

      const { username } = resolved;

      /**
       * Is this somebody who already has an account?
       *
       * Asked BEFORE minting, because minting is what gives one human a second
       * identity. Parents are the case this matters most for: a mother who is
       * also a teacher here, or a parent of children at two schools in the same
       * trust, would otherwise end up with a login per school and a password per
       * login. Since 0197 a membership can be a parent's, so there is somewhere
       * proper to put them.
       *
       * Reported and skipped on the first pass; the administrator confirms, and
       * the second pass links. Never linked automatically: the evidence is a
       * phone number and an email, and both get shared — a family landline, a
       * school office number typed as a fallback — so a wrong match here shows
       * somebody another family's child.
       */
      const candidate = linkable.for({ phone: guardian.phone, email: guardian.email });

      if (candidate && !confirmed.has(guardian.id)) {
        results.push({
          ...base,
          ok: false,
          linkCandidate: {
            fullName: candidate.fullName,
            email: candidate.email,
            alreadyHere: candidate.alreadyHere,
          },
        });
        continue;
      }

      if (candidate) {
        // Confirmed. No password and no SMS: the account already has one, and
        // issuing a second would either overwrite the password they use
        // elsewhere or leave them with two. If they have forgotten it, the
        // login screen's reset is the way back — not a new account.
        const linked = await linkAccountToSchool(
          candidate.userId,
          session.schoolId,
          parentRoleId,
          'parent',
        );

        if (!linked.ok) {
          results.push({ ...base, ok: false, error: linked.error });
          continue;
        }

        await admin
          .from('guardians')
          .update({
            // What they actually type, which is the existing account's address —
            // NOT the `{phone}@{code}.parent.local` this school would have
            // minted, because that account was never created.
            username: candidate.email ?? username,
            login_enabled: true,
            profile_id: candidate.userId,
          })
          .eq('id', guardian.id)
          .eq('school_id', session.schoolId);

        results.push({
          ...base,
          ok: true,
          linked: true,
          username: candidate.email ?? username,
          smsStatus: 'skipped',
          smsDetail: 'They sign in with the password they already use.',
          emailStatus: 'skipped',
          emailDetail: 'They sign in with the password they already use.',
        });
        continue;
      }

      const email = resolved.email;
      const password = passwordFor(parsed.data.passwordMode, parsed.data.password);

      const { data: created, error: authError } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name: guardian.full_name, role: 'parent' },
      });

      if (authError || !created.user) {
        results.push({
          ...base,
          ok: false,
          error: authError?.message.toLowerCase().includes('already')
            ? `The username "${username}" is already taken`
            : (authError?.message ?? 'Could not create the account'),
        });
        continue;
      }

      const { error: profileError } = await admin.from('profiles').upsert({
        id: created.user.id,
        email,
        full_name: guardian.full_name,
        phone: guardian.phone,
        role: 'parent',
        // The portal role, not null. Since 0133 every clause that shows a parent
        // their own child's row asks `can_access()`, and a login with no role
        // would open a portal with every page refused.
        role_id: parentRoleId,
        school_id: session.schoolId,
        is_active: true,
      });

      if (profileError) {
        // Roll the auth user back rather than leave an account whose profile
        // does not exist — it can sign in, and then nothing works.
        await admin.auth.admin.deleteUser(created.user.id);
        results.push({ ...base, ok: false, error: profileError.message });
        continue;
      }

      await admin
        .from('guardians')
        .update({ username, login_enabled: true, profile_id: created.user.id })
        .eq('id', guardian.id)
        .eq('school_id', session.schoolId);

      if (parsed.data.passwordMode === 'otp') {
        // No password leaves this function: the OTP is the whole handover.
        const sent = await sendSetPasswordCode({
          userId: created.user.id,
          schoolId: session.schoolId,
          schoolName: session.school?.name ?? 'School',
          portal: 'parent',
          phone: guardian.phone,
          email: guardian.email,
          channels: { sms: true, email: true },
          activateUrl: await activateUrl(),
        });

        // Nobody at school knows this one; the row says "waiting for the OTP"
        // until the trigger in 0639 clears it when they choose their own.
        await storeIssuedPasswords([
          {
            profileId: created.user.id,
            schoolId: session.schoolId,
            password: null,
            source: 'otp',
            mustChange: false,
            actorId: session.userId,
          },
        ]);

        results.push({
          ...base,
          ok: true,
          otp: true,
          username,
          smsStatus: sent.sms.status,
          smsDetail: sent.sms.detail,
          emailStatus: sent.email.status,
          emailDetail: sent.email.detail,
        });
        continue;
      }

      await storeIssuedPasswords([
        {
          profileId: created.user.id,
          schoolId: session.schoolId,
          password,
          source: 'created',
          mustChange: parsed.data.forceChange,
          actorId: session.userId,
        },
      ]);

      const delivery = await deliverCredentials(
        {
          schoolId: session.schoolId,
          schoolName: session.school?.name ?? 'School',
          schoolCode: session.school?.code ?? '',
          actorId: session.userId,
          link,
        },
        {
          id: guardian.id,
          profileId: created.user.id,
          name: guardian.full_name,
          phone: guardian.phone,
          email: guardian.email,
        },
        username,
        password,
        children.get(guardian.id)?.names ?? [],
        { sms: parsed.data.sendSms, email: parsed.data.sendEmail, push: parsed.data.sendPush },
        'login',
        parsed.data.forceChange,
      );

      results.push({
        ...base,
        ok: true,
        username,
        password,
        mustChange: parsed.data.forceChange,
        smsStatus: delivery.sms.status,
        smsDetail: delivery.sms.detail,
        emailStatus: delivery.email.status,
        emailDetail: delivery.email.detail,
        pushStatus: delivery.push?.status,
        pushDetail: delivery.push?.detail,
      });
    }

    revalidate();
    return ok({ activated: results.filter((r) => r.ok).length, results });
  } catch (error) {
    return failed(error, { action: 'activateGuardianAccounts' });
  }
}

/**
 * Issue a new password and send it.
 *
 * Not "resend": nothing can read the old password back, so the honest operation
 * is a reset. Said plainly here because a school that believes it is re-sending
 * the original will not warn the parent that the one they wrote down has
 * stopped working.
 */
export async function resendGuardianCredentials(
  input: unknown,
): Promise<ActionResult<{ sent: number; results: GuardianCredentialResult[] }>> {
  const parsed = resendCredentialsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can reset parent passwords.');
    }

    const supabase = await createClient();
    const admin = createAdminClient();

    const { data: guardians, error } = await supabase
      .from('guardians')
      .select('id, full_name, phone, email, username, profile_id, login_enabled')
      .in('id', parsed.data.guardianIds);

    if (error) return failed(error, { action: 'resendGuardianCredentials' });

    const children = await loadChildren(supabase, parsed.data.guardianIds);
    const link = await loginUrl();

    const results: GuardianCredentialResult[] = [];

    for (const guardian of guardians ?? []) {
      const base = {
        guardianId: guardian.id,
        name: guardian.full_name,
        phone: guardian.phone,
      };

      if (!guardian.profile_id || !guardian.username) {
        results.push({ ...base, ok: false, error: 'No login has been created yet' });
        continue;
      }

      if (parsed.data.passwordMode === 'otp') {
        // The password is NOT changed. The one they have keeps working until
        // they choose a new one with this OTP.
        const sent = await sendSetPasswordCode({
          userId: guardian.profile_id,
          schoolId: session.schoolId,
          schoolName: session.school?.name ?? 'School',
          portal: 'parent',
          phone: guardian.phone,
          email: guardian.email,
          channels: { sms: true, email: true },
          activateUrl: await activateUrl(),
        });

        results.push({
          ...base,
          ok: true,
          otp: true,
          username: guardian.username,
          smsStatus: sent.sms.status,
          smsDetail: sent.sms.detail,
          emailStatus: sent.email.status,
          emailDetail: sent.email.detail,
        });
        continue;
      }

      const password = passwordFor(parsed.data.passwordMode, parsed.data.password);

      const { error: updateError } = await admin.auth.admin.updateUserById(guardian.profile_id, {
        password,
      });

      if (updateError) {
        results.push({ ...base, ok: false, error: updateError.message });
        continue;
      }

      // After the update, never before: the update fires the 0639 trigger
      // that clears whatever was stored for the old password.
      await storeIssuedPasswords([
        {
          profileId: guardian.profile_id,
          schoolId: session.schoolId,
          password,
          source: 'reset',
          mustChange: parsed.data.forceChange,
          actorId: session.userId,
        },
      ]);

      const delivery = await deliverCredentials(
        {
          schoolId: session.schoolId,
          schoolName: session.school?.name ?? 'School',
          schoolCode: session.school?.code ?? '',
          actorId: session.userId,
          link,
        },
        {
          id: guardian.id,
          profileId: guardian.profile_id,
          name: guardian.full_name,
          phone: guardian.phone,
          email: guardian.email,
        },
        guardian.username,
        password,
        children.get(guardian.id)?.names ?? [],
        { sms: parsed.data.sendSms, email: parsed.data.sendEmail, push: parsed.data.sendPush },
        'reset',
        parsed.data.forceChange,
      );

      results.push({
        ...base,
        ok: true,
        username: guardian.username,
        password,
        mustChange: parsed.data.forceChange,
        smsStatus: delivery.sms.status,
        smsDetail: delivery.sms.detail,
        emailStatus: delivery.email.status,
        emailDetail: delivery.email.detail,
        pushStatus: delivery.push?.status,
        pushDetail: delivery.push?.detail,
      });
    }

    revalidate();
    return ok({ sent: results.filter((r) => r.ok).length, results });
  } catch (error) {
    return failed(error, { action: 'resendGuardianCredentials' });
  }
}

/**
 * Shut a login without deleting the parent.
 *
 * Two writes, because there are two doors: `guardians.login_enabled` is what the
 * directory shows, and `profiles.is_active` is what the middleware checks on
 * every request. Setting only the first would leave a "disabled" account signing
 * in perfectly well, which is the worst of both.
 */
export async function setGuardianLoginEnabled(
  guardianId: string,
  enabled: boolean,
): Promise<ActionResult<null>> {
  const result = await setGuardianLoginsEnabled({ ids: [guardianId], enabled });
  if (!result.ok) return result;
  if (result.data.updated === 0) {
    return fail('No login has been created for this parent yet.');
  }
  return ok(null);
}

/**
 * The same switch for a whole selection at once.
 *
 * Parents without a login are skipped and counted rather than refused: "turn
 * off the 300 ticked rows" must not fail because forty of them never had one.
 */
export async function setGuardianLoginsEnabled(
  input: unknown,
): Promise<ActionResult<{ updated: number; skipped: number }>> {
  const parsed = setLoginsEnabledSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can change parent logins.');
    }

    const supabase = await createClient();
    const admin = createAdminClient();

    // In chunks, so a thousand ids never become one URL the proxy refuses.
    const rows: { id: string; profile_id: string | null }[] = [];
    for (let at = 0; at < parsed.data.ids.length; at += 200) {
      const { data, error } = await supabase
        .from('guardians')
        .select('id, profile_id')
        .in('id', parsed.data.ids.slice(at, at + 200));
      if (error) return failed(error, { action: 'setGuardianLoginsEnabled' });
      rows.push(...(data ?? []));
    }

    // Never the administrator's own account when switching off: one person can
    // be staff and a parent, and a bulk "disable" must not lock them out.
    const withLogin = rows.filter(
      (row) => row.profile_id && (parsed.data.enabled || row.profile_id !== session.userId),
    );
    for (let at = 0; at < withLogin.length; at += 200) {
      const chunk = withLogin.slice(at, at + 200);

      const { error } = await admin
        .from('guardians')
        .update({ login_enabled: parsed.data.enabled })
        .in('id', chunk.map((row) => row.id))
        .eq('school_id', session.schoolId);
      if (error) return failed(error, { action: 'setGuardianLoginsEnabled' });

      const { error: profileError } = await admin
        .from('profiles')
        .update({ is_active: parsed.data.enabled })
        .in('id', chunk.map((row) => row.profile_id as string));
      if (profileError) return failed(profileError, { action: 'setGuardianLoginsEnabled' });
    }

    revalidate();
    return ok({ updated: withLogin.length, skipped: rows.length - withLogin.length });
  } catch (error) {
    return failed(error, { action: 'setGuardianLoginsEnabled' });
  }
}

/**
 * An administrator sets ONE parent's password — typed, or made up here.
 *
 * Kept (sealed) so it can be shown again on the accounts screen until the
 * parent changes it, and sent by whichever channels were ticked. With
 * `forceChange` the parent is sent to `/change-password` at the next sign-in.
 */
export async function setGuardianPassword(
  input: unknown,
): Promise<ActionResult<GuardianCredentialResult>> {
  const parsed = setAccountPasswordSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can set parent passwords.');
    }

    const supabase = await createClient();
    const { data: guardian, error } = await supabase
      .from('guardians')
      .select('id, full_name, phone, email, username, profile_id')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (error) return failed(error, { action: 'setGuardianPassword' });
    if (!guardian) return fail('That parent is no longer on the list.');
    if (!guardian.profile_id || !guardian.username) {
      return fail('Create a login for this parent first.');
    }

    const password = parsed.data.password || generatePassword();
    const admin = createAdminClient();

    const { error: updateError } = await admin.auth.admin.updateUserById(guardian.profile_id, {
      password,
    });
    if (updateError) return fail(updateError.message);

    await storeIssuedPasswords([
      {
        profileId: guardian.profile_id,
        schoolId: session.schoolId,
        password,
        source: 'admin_set',
        mustChange: parsed.data.forceChange,
        actorId: session.userId,
      },
    ]);

    const children = await loadChildren(supabase, [guardian.id]);
    const delivery = await deliverCredentials(
      {
        schoolId: session.schoolId,
        schoolName: session.school?.name ?? 'School',
        schoolCode: session.school?.code ?? '',
        actorId: session.userId,
        link: await loginUrl(),
      },
      {
        id: guardian.id,
        profileId: guardian.profile_id,
        name: guardian.full_name,
        phone: guardian.phone,
        email: guardian.email,
      },
      guardian.username,
      password,
      children.get(guardian.id)?.names ?? [],
      { sms: parsed.data.sendSms, email: parsed.data.sendEmail, push: parsed.data.sendPush },
      'reset',
      parsed.data.forceChange,
    );

    revalidate();
    return ok({
      guardianId: guardian.id,
      name: guardian.full_name,
      phone: guardian.phone,
      ok: true,
      username: guardian.username,
      password,
      mustChange: parsed.data.forceChange,
      smsStatus: delivery.sms.status,
      smsDetail: delivery.sms.detail,
      emailStatus: delivery.email.status,
      emailDetail: delivery.email.detail,
      pushStatus: delivery.push?.status,
      pushDetail: delivery.push?.detail,
    });
  } catch (error) {
    return failed(error, { action: 'setGuardianPassword' });
  }
}

/**
 * Move a batch of parents onto a different portal role.
 *
 * This is what "roles and permissions for parents" looks like in practice: a
 * school defines a "Parent (fees hidden)" role once and points a hundred logins
 * at it, rather than ticking boxes per family.
 */
export async function assignGuardianRole(
  guardianIds: string[],
  roleId: string,
): Promise<ActionResult<{ updated: number }>> {
  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can change parent roles.');
    }

    const supabase = await createClient();

    // The role must be one of this school's PARENT roles. A staff role here
    // would hand a family the dashboard's grants, which is the one mistake this
    // screen must not make possible.
    const { data: role } = await supabase
      .from('roles')
      .select('id, scope')
      .eq('id', roleId)
      .eq('school_id', session.schoolId)
      .maybeSingle();

    if (!role) return fail('That role no longer exists.');
    if (role.scope !== 'parent') {
      return fail('That is a staff role. Pick a role from the Parent list.');
    }

    const { data: guardians } = await supabase
      .from('guardians')
      .select('profile_id')
      .in('id', guardianIds);

    const profileIds = (guardians ?? [])
      .map((row) => row.profile_id)
      .filter((value): value is string => Boolean(value));

    if (profileIds.length === 0) return fail('None of the selected parents has a login yet.');

    const admin = createAdminClient();

    /**
     * The role is granted AT THIS SCHOOL, not on the person.
     *
     * `profiles.role_id` is a single pointer that means "the role held in the
     * school currently active on this profile" (0195). Writing it directly for
     * a parent whose active school is a different one would hand them this
     * school's role while the other school's rows are on screen — the exact
     * cross-tenant mix-up memberships exist to prevent. So the grant is written
     * where it belongs, on the membership.
     */
    const { data: members, error: memberError } = await admin
      .from('school_members')
      .select('id, user_id')
      .eq('school_id', session.schoolId)
      .in('user_id', profileIds);

    if (memberError) return failed(memberError, { action: 'profileIds' });

    if (members?.length) {
      const { error: grantError } = await admin.from('school_member_roles').upsert(
        members.map((member) => ({ member_id: member.id, role_id: roleId })),
        { onConflict: 'member_id,role_id' },
      );
      if (grantError) return failed(grantError, { action: 'profileIds' });
    }

    /*
      And on the pointer too, but only for the people this school is currently
      the active one for — `can_access()` reads the membership, while a handful
      of legacy checks still read `profiles.role_id`, and the two must not
      disagree about the school on screen.
    */
    const { error } = await admin
      .from('profiles')
      .update({ role_id: roleId })
      .in('id', profileIds)
      .eq('school_id', session.schoolId);

    if (error) return failed(error, { action: 'profileIds' });

    revalidate();
    return ok({ updated: profileIds.length });
  } catch (error) {
    return failed(error, { action: 'profileIds' });
  }
}

/* -------------------------------------------------------------------------- */
/* Delivery                                                                   */
/* -------------------------------------------------------------------------- */

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * The children behind each parent: their names, for the message that goes out,
 * and the admission number a login can be keyed on.
 *
 * Read through the TENANT client so RLS decides which links are visible — the
 * same rows the directory just showed. Two queries for the whole batch, not one
 * per parent: four hundred parents would otherwise be eight hundred round trips
 * before a single account is created.
 *
 * ── Which admission number ─────────────────────────────────────────────────
 * The PRIMARY link's, falling back to the first by admission number so the
 * answer is stable across runs. One adult is one login however many children
 * they have, so a father of three has to be keyed on one of them — and the
 * primary link is the school's own answer to "which child is this family filed
 * under", already used to decide who a single-recipient message goes to.
 */
interface GuardianChildren {
  names: string[];
  /** The admission number an `admission`-sourced username is built from. */
  admissionNo: string | null;
}

async function loadChildren(
  supabase: SupabaseClient,
  guardianIds: string[],
): Promise<Map<string, GuardianChildren>> {
  const out = new Map<string, GuardianChildren>();
  if (guardianIds.length === 0) return out;

  const { data: links } = await supabase
    .from('guardian_students')
    .select('guardian_id, student_id, is_primary')
    .in('guardian_id', guardianIds);

  const studentIds = [...new Set((links ?? []).map((link) => link.student_id))];
  if (studentIds.length === 0) return out;

  /*
    Two queries rather than a PostgREST embed. `database.ts` is written by hand
    and carries no relationship metadata, so `students(first_name)` type-checks
    as an error string — and the round trip saved would not be worth teaching
    the type file about a join used in one place.
  */
  const { data: students } = await supabase
    .from('students')
    .select('id, first_name, last_name, admission_no')
    .in('id', studentIds);

  const studentById = new Map((students ?? []).map((student) => [student.id, student]));

  // Sorted so the fallback is the LOWEST admission number rather than whatever
  // order PostgREST happened to return — a username that changes between two
  // runs of the same batch is a family who cannot sign in.
  const ordered = [...(links ?? [])].sort((a, b) => {
    if (a.is_primary !== b.is_primary) return a.is_primary ? -1 : 1;
    const left = studentById.get(a.student_id)?.admission_no ?? '';
    const right = studentById.get(b.student_id)?.admission_no ?? '';
    return left.localeCompare(right);
  });

  for (const link of ordered) {
    const student = studentById.get(link.student_id);
    if (!student) continue;

    const held = out.get(link.guardian_id) ?? { names: [], admissionNo: null };
    const name = [student.first_name, student.last_name].filter(Boolean).join(' ').trim();
    if (name) held.names.push(name);

    const admission = student.admission_no?.trim();
    if (admission && !held.admissionNo) held.admissionNo = admission;

    out.set(link.guardian_id, held);
  }

  return out;
}

/** `f`, `m` or `g` — what keeps a father's login apart from a mother's. */
const RELATION_LETTER: Record<string, string> = { father: 'f', mother: 'm', guardian: 'g' };

/**
 * The address this parent's account is created under, for the chosen source.
 *
 * Returns the username the family types AND the auth address it resolves to,
 * because for two of the three sources those are different strings and for the
 * third they are the same one — and a caller that had to know which case it was
 * in would get it wrong for `email`.
 */
function resolveUsername(
  source: UsernameSource,
  guardian: { phone: string; email: string | null; relation: string },
  admissionNo: string | null,
  codeSlug: string,
): { username: string; email: string } | { error: string } {
  if (source === 'email') {
    const email = guardian.email?.trim().toLowerCase();
    if (!email) {
      return {
        error: 'No email address on record, and email was chosen as the username',
      };
    }
    // The real address, used as-is. No synthetic domain: this is the one source
    // that produces an account which can use the login screen's own reset.
    return { username: email, email };
  }

  if (source === 'admission') {
    if (!admissionNo) {
      return {
        error: 'No child with an admission number is linked, so no username can be built',
      };
    }
    const letter = RELATION_LETTER[guardian.relation] ?? 'g';
    const username = slugify(`${admissionNo}${letter}`);
    if (!username) return { error: 'That admission number has no usable characters' };
    return { username, email: `${username}@${codeSlug}.parent.local` };
  }

  const username = slugify(guardian.phone);
  if (!username) return { error: 'No usable mobile number on record' };
  return { username, email: `${username}@${codeSlug}.parent.local` };
}

async function resolveParentRoleId(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<string | null> {
  const { data: role } = await supabase
    .from('roles')
    .select('id')
    .eq('school_id', schoolId)
    .eq('scope', 'parent')
    .order('created_at')
    .limit(1)
    .maybeSingle();

  if (role) return role.id;

  // No parent role at all means a tenant created before 0133's trigger, or one
  // whose role was deleted. Minting it is cheaper than refusing the batch.
  const { data } = await supabase.rpc('ensure_parent_role', { p_school_id: schoolId });
  return data ?? null;
}

/**
 * Send one parent their credentials, by every channel the school has switched
 * on.
 *
 * SMS is the channel that matters and the one the school code, the username and
 * the password are shaped for; email goes out alongside it when the parent has
 * a real address, because a message a person can search their inbox for six
 * months later is worth the extra call.
 *
 * Both channels are the CALLER's choice. A school with no gateway at all runs
 * with both off and prints the results table, which is why neither flag being
 * set is a legitimate run rather than an error.
 *
 * Nothing throws. A gateway that is down must not undo the account that was just
 * created — the administrator can see the delivery status per row and per
 * channel and re-send, and every attempt is in `message_log` either way.
 */
async function deliverCredentials(
  school: {
    schoolId: string;
    schoolName: string;
    schoolCode: string;
    actorId: string;
    /** The sign-in page the message points at. */
    link: string;
  },
  guardian: { id: string; profileId: string; name: string; phone: string; email: string | null },
  username: string,
  password: string,
  children: string[],
  channels: { sms: boolean; email: boolean; push?: boolean },
  /**
   * Which of the two messages this is.
   *
   * Not cosmetic: they are two DLT registrations, and sending a reset under the
   * login id is accepted by the gateway, dropped by the carrier and logged as
   * `sent` — see `PARENT_RESET_SMS_DLT_TEMPLATE`. It also decides the
   * `message_log.purpose`, which is how "we reset four hundred passwords on
   * Tuesday" stays answerable.
   */
  kind: 'login' | 'reset',
  /** Named in the app notification, so they are not surprised at sign-in. */
  mustChange = false,
): Promise<{
  sms: { status: 'sent' | 'failed' | 'skipped'; detail: string };
  email: { status: 'sent' | 'failed' | 'skipped'; detail: string };
  push?: { status: 'sent' | 'failed' | 'skipped'; detail: string };
}> {
  const reset = kind === 'reset';
  const smsFields = {
    name: guardian.name,
    schoolCode: school.schoolCode,
    username,
    password,
    link: school.link,
  };

  const target = {
    schoolId: school.schoolId,
    actorId: school.actorId,
    purpose: reset ? PARENT_RESET_PURPOSE : PARENT_LOGIN_PURPOSE,
    entityType: 'guardian',
    entityId: guardian.id,
    /*
      The body IS the password, so none of it is written to the log.

      This flag was missing, and the consequences were not theoretical.
      `send.ts` records `preview: redact(body)` for an unflagged send, and
      `redact()` masks a run of eight or more CAPITALS and digits —
      `generatePassword()` above mints four lowercase letters and four digits
      (`mkqr4783`), which that pattern cannot match. So the whole sentence
      "Dear Parent, your school portal login for DEMO is 9840022317 and
      password is mkqr4783" went into `message_log.preview`, where it was
      legible to every member of the school holding the communication module,
      to anybody who exported the log to a spreadsheet, and — the phone's
      Messages screen printing `preview` verbatim under a "Copy the message"
      button — to anybody holding an unlocked family phone.

      `send.ts` now also suppresses the preview by PURPOSE, which is what
      covers a credential message queued rather than sent inline (the outbox
      row carries no such flag). This is the caller's half of the same rule:
      the row is still written, because "credentials went to this number at
      10:04" is the whole point of the log and the only place that answer
      exists. It is the CONTENT that is dropped.
    */
    secret: true,
  };

  const sms = channels.sms
    ? await sendSms(
        target,
        guardian.phone,
        reset ? parentResetSms(smsFields) : parentLoginSms(smsFields),
        // A login credential, so the platform's DLT unless this school
        // registered its own — see `SmsRegistration` and 0492.
        { authKey: reset ? PARENT_RESET_TEMPLATE_KEY : PARENT_LOGIN_TEMPLATE_KEY },
      )
    : { status: 'skipped' as const, detail: 'Not sent — SMS was switched off for this run.' };

  let email: { status: 'sent' | 'failed' | 'skipped'; detail: string } = {
    status: 'skipped',
    detail: channels.email
      ? 'No email address on file.'
      : 'Not sent — email was switched off for this run.',
  };

  if (channels.email && guardian.email) {
    const body = (reset ? parentResetEmailBody : parentLoginEmailBody)(
      school.schoolName,
      school.schoolCode,
      guardian.name,
      username,
      password,
      children,
      school.link,
    );
    const outcome = await sendEmail(
      target,
      guardian.email,
      reset
        ? parentResetEmailSubject(school.schoolName)
        : parentLoginEmailSubject(school.schoolName),
      `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(body)}</pre>`,
      body,
    );
    email = { status: outcome.status, detail: outcome.detail };
  }

  /*
    Stamped when EITHER channel landed. The question the office asks this column
    is "did this family ever receive their password", and an email that arrived
    answers it as well as a text that did.
  */
  if (sms.status === 'sent' || email.status === 'sent') {
    const admin = createAdminClient();
    await admin
      .from('guardians')
      .update({ credentials_sent_at: new Date().toISOString() })
      .eq('id', guardian.id);
  }

  const push = channels.push
    ? await sendLoginNotice({
        schoolId: school.schoolId,
        actorId: school.actorId,
        profileId: guardian.profileId,
        kind,
        username,
        carriedBy: [
          ...(sms.status === 'sent' ? ['SMS'] : []),
          ...(email.status === 'sent' ? ['email'] : []),
        ],
        mustChange,
        entityType: 'guardian',
        entityId: guardian.id,
      })
    : undefined;

  return { sms: { status: sms.status, detail: sms.detail }, email, push };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
