'use server';

import { randomInt } from 'node:crypto';

import { revalidatePath } from 'next/cache';

import { describeError, fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { linkAccountToSchool, prefetchLinkableAccounts } from '@/lib/auth/linkable-account';
import { activateUrl, loginUrl } from '@/lib/auth/activate-url';
import { sendSetPasswordCode } from '@/lib/auth/auth-challenge';
import { storeIssuedPasswords } from '@/lib/auth/issued-password';
import { sendLoginNotice } from '@/features/accounts/login-notice';
import { setAccountPasswordSchema, setLoginsEnabledSchema } from '@/features/accounts/schema';
import { resolveCustomFields } from '@/features/custom-fields/apply';
import { enforceRequiredFields } from '@/features/custom-fields/enforce';
import { slugify } from '@/lib/format';
import { sendEmail, sendSms } from '@/lib/messaging/send';
import {
  activateAccountsSchema,
  resetStaffCredentialsSchema,
  staffDocumentSchema,
  staffSchema,
  type StaffPasswordMode,
  type StaffUsernameSource,
} from '@/features/staff/schema';
import {
  STAFF_LOGIN_PURPOSE,
  STAFF_LOGIN_TEMPLATE_KEY,
  STAFF_RESET_PURPOSE,
  STAFF_RESET_TEMPLATE_KEY,
  staffLoginEmailBody,
  staffLoginEmailSubject,
  staffLoginSms,
  staffResetEmailBody,
  staffResetEmailSubject,
  staffResetSms,
} from '@/features/staff/sms-template';
import type { StaffDocument, TablesUpdate } from '@/types/database';

const PATHS = ['/staff', '/settings/accounts', '/dashboard'];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

/**
 * A password a person can read off an SMS and type on a keypad.
 *
 * The same shape and the same reasoning as the parent one: no `0`/`O`, no
 * `1`/`l`/`I`, four letters then four digits, so it survives being read aloud
 * down a bad phone line by somebody who did not write it down. `randomInt` is
 * the CSPRNG rather than `Math.random`, which is not one and would make every
 * password in a batch predictable from any other.
 *
 * This is a FIRST password, delivered out of band, on an account the holder is
 * told to change — not a defence against an offline attack on a stolen hash.
 */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';

function generatePassword(): string {
  let out = '';
  for (let i = 0; i < 4; i += 1) out += LETTERS[randomInt(LETTERS.length)];
  for (let i = 0; i < 4; i += 1) out += DIGITS[randomInt(DIGITS.length)];
  return out;
}

function passwordFor(mode: StaffPasswordMode, shared: string): string {
  return mode === 'shared' ? shared : generatePassword();
}

/**
 * The address this staff account is created under, for the chosen source.
 *
 * Returns the username they type AND the auth address it resolves to, because
 * for two of the three sources those are different strings and for the third
 * they are the same one — and a caller that had to know which case it was in
 * would get it wrong for `email`.
 */
function resolveStaffUsername(
  source: StaffUsernameSource,
  staff: { employee_no: string | null; phone: string | null; email: string | null },
  codeSlug: string,
): { username: string; email: string } | { error: string } {
  if (source === 'email') {
    const email = staff.email?.trim().toLowerCase();
    if (!email) {
      return { error: 'No email address on record, and email was chosen as the username' };
    }
    // The real address, used as-is. No synthetic domain: this is the one source
    // that produces an account which can use the login screen's own reset.
    return { username: email, email };
  }

  const raw = source === 'employee_no' ? staff.employee_no : staff.phone;
  const username = slugify(raw ?? '');
  if (!username) {
    return {
      error: `No ${source === 'employee_no' ? 'employee ID' : 'phone number'} on record`,
    };
  }
  return { username, email: `${username}@${codeSlug}.staff.local` };
}

/**
 * Send one staff member their credentials, by every channel asked for.
 *
 * Nothing throws. A gateway that is down must not undo the account that was
 * just created — the administrator sees the delivery status per row and per
 * channel and can re-send, and every attempt is in `message_log` either way.
 *
 * `kind` is not cosmetic: the login and the reset are two DLT registrations,
 * and sending one under the other's id is accepted by the gateway, dropped by
 * the carrier and logged as `sent`.
 */
async function deliverStaffCredentials(
  school: {
    schoolId: string;
    schoolName: string;
    schoolCode: string;
    actorId: string;
    /** The sign-in page the message points at. */
    link: string;
  },
  staff: {
    id: string;
    profileId: string;
    name: string;
    phone: string | null;
    email: string | null;
    role: string | null;
  },
  username: string,
  password: string,
  channels: { sms: boolean; email: boolean; push?: boolean },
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
    name: staff.name,
    schoolCode: school.schoolCode,
    username,
    password,
    link: school.link,
  };

  const target = {
    schoolId: school.schoolId,
    actorId: school.actorId,
    purpose: reset ? STAFF_RESET_PURPOSE : STAFF_LOGIN_PURPOSE,
    entityType: 'staff',
    entityId: staff.id,
  };

  const sms = channels.sms
    ? await sendSms(
        target,
        staff.phone,
        reset ? staffResetSms(smsFields) : staffLoginSms(smsFields),
        // A login credential, so the platform's DLT unless this school
        // registered its own — see `SmsRegistration` and 0492.
        { authKey: reset ? STAFF_RESET_TEMPLATE_KEY : STAFF_LOGIN_TEMPLATE_KEY },
      )
    : { status: 'skipped' as const, detail: 'Not sent — SMS was switched off for this run.' };

  let email: { status: 'sent' | 'failed' | 'skipped'; detail: string } = {
    status: 'skipped',
    detail: channels.email
      ? 'No email address on file.'
      : 'Not sent — email was switched off for this run.',
  };

  if (channels.email && staff.email) {
    const body = (reset ? staffResetEmailBody : staffLoginEmailBody)(
      school.schoolName,
      school.schoolCode,
      staff.name,
      username,
      password,
      staff.role,
      school.link,
    );
    const outcome = await sendEmail(
      target,
      staff.email,
      reset
        ? staffResetEmailSubject(school.schoolName)
        : staffLoginEmailSubject(school.schoolName),
      `<pre style="font-family:inherit;white-space:pre-wrap">${escapeHtml(body)}</pre>`,
      body,
    );
    email = { status: outcome.status, detail: outcome.detail };
  }

  const push = channels.push
    ? await sendLoginNotice({
        schoolId: school.schoolId,
        actorId: school.actorId,
        profileId: staff.profileId,
        kind,
        username,
        carriedBy: [
          ...(sms.status === 'sent' ? ['SMS'] : []),
          ...(email.status === 'sent' ? ['email'] : []),
        ],
        mustChange,
        entityType: 'staff',
        entityId: staff.id,
      })
    : undefined;

  return { sms: { status: sms.status, detail: sms.detail }, email, push };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function normalise(values: Record<string, unknown>): TablesUpdate<'staff'> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, value === '' ? null : value]),
  ) as TablesUpdate<'staff'>;
}

/**
 * Department and designation names are denormalised onto the staff row so the
 * directory renders without joins. Resolve them from the ids on every write.
 */
async function resolveLabels(
  supabase: Awaited<ReturnType<typeof createClient>>,
  departmentId: string | null,
  designationId: string | null,
) {
  const [department, designation] = await Promise.all([
    departmentId
      ? supabase.from('departments').select('name').eq('id', departmentId).maybeSingle()
      : Promise.resolve({ data: null }),
    designationId
      ? supabase.from('designations').select('name').eq('id', designationId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return {
    department: department.data?.name ?? null,
    designation: designation.data?.name ?? null,
  };
}

/**
 * What the school's employee register would give the next person added here.
 *
 * ── Why this could not be asked before ──────────────────────────────────────
 * 0089 gave staff a numbering series and a trigger that fills a blank id from
 * it — but only for a school that had configured a run, which no school had.
 * So the form had nothing it could promise and shipped as a plain box, and
 * every school has been reading the last id off a list and adding one. 0505
 * removed the gate: a school with no run of its own gets the built-in EMP
 * shape, positioned past the highest id already on the roll.
 *
 * `''` means the register could not answer, which the form reads as "this
 * school numbers by hand".
 */
export async function peekNextEmployeeNo(): Promise<ActionResult<string>> {
  try {
    const session = await requirePage('staff');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('preview_series_no', {
      p_school_id: session.schoolId,
      p_doc_type: 'employee',
    });
    if (error) return failed(error, { action: 'peekNextEmployeeNo' });

    return ok((data as string | null) ?? '');
  } catch (error) {
    return failed(error, { action: 'peekNextEmployeeNo' });
  }
}

export async function createStaff(
  input: unknown,
): Promise<ActionResult<{ id: string; employeeNo: string }>> {
  const parsed = staffSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('staff', 'edit');
    const supabase = await createClient();
    const values = normalise(parsed.data);
    const labels = await resolveLabels(
      supabase,
      values.department_id ?? null,
      values.designation_id ?? null,
    );

    const custom = await resolveCustomFields(['staff'], parsed.data.custom_fields);
    if (!custom.ok) return fail('Please correct the highlighted fields.', custom.fieldErrors);


    const required = await enforceRequiredFields('staff', parsed.data);

    if (!required.ok) return fail('Please correct the highlighted fields.', required.fieldErrors);

    /*
     * A blank employee id comes back filled: `assign_employee_no` takes it from
     * the school's register inside this insert (0505), which is what lets the
     * form offer a number without two saves claiming the same one.
     */
    const { data, error } = await supabase
      .from('staff')
      .insert({
        ...values,
        ...labels,
        custom_fields: custom.values,
        first_name: parsed.data.first_name,
        school_id: session.schoolId,
      })
      .select('id, employee_no')
      .single();

    if (error) {
      return fail(
        error.code === '23505'
          ? `Employee ID "${parsed.data.employee_no}" is already in use.`
          : // The register's own refusal, when it has one to make — a RAISE
            // EXCEPTION never reaches a toast unless the action reads it.
            (error.code === 'P0001' && error.message) || describeError(error),
      );
    }

    refresh();
    return ok({ id: data.id, employeeNo: data.employee_no ?? '' });
  } catch (error) {
    return failed(error, { action: 'createStaff' });
  }
}

export async function updateStaff(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = staffSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  if (parsed.data.reporting_head_id === id) {
    return fail('A staff member cannot report to themselves.', {
      reporting_head_id: ['Choose someone else.'],
    });
  }

  try {
    await requirePage('staff', 'edit');
    const supabase = await createClient();
    const values = normalise(parsed.data);
    const labels = await resolveLabels(
      supabase,
      values.department_id ?? null,
      values.designation_id ?? null,
    );

    // Read the stored bag before writing it: a staff record can hold answers to
    // questions that have since been taken off this form, and replacing the
    // column outright would delete them without a word.
    const { data: existing } = await supabase
      .from('staff')
      .select('custom_fields')
      .eq('id', id)
      .maybeSingle();

    const custom = await resolveCustomFields(
      ['staff'],
      parsed.data.custom_fields,
      existing?.custom_fields,
    );
    if (!custom.ok) return fail('Please correct the highlighted fields.', custom.fieldErrors);


    const required = await enforceRequiredFields('staff', parsed.data);

    if (!required.ok) return fail('Please correct the highlighted fields.', required.fieldErrors);

    const { error } = await supabase
      .from('staff')
      .update({ ...values, ...labels, custom_fields: custom.values })
      .eq('id', id);

    if (error) {
      return fail(
        error.code === '23505'
          ? `Employee ID "${parsed.data.employee_no}" is already in use.`
          : describeError(error),
      );
    }

    refresh();
    revalidatePath(`/staff/${id}`);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateStaff' });
  }
}

export async function deleteStaff(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('staff', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('staff').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteStaff' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteStaff' });
  }
}

/** Append an uploaded document to the staff member's document list. */
export async function addStaffDocument(input: unknown): Promise<ActionResult<null>> {
  const parsed = staffDocumentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('staff', 'edit');
    const supabase = await createClient();

    const { data: staff } = await supabase
      .from('staff')
      .select('documents')
      .eq('id', parsed.data.staffId)
      .maybeSingle();

    if (!staff) return fail('That staff member no longer exists.');

    const next: StaffDocument[] = [
      ...staff.documents,
      {
        name: parsed.data.name,
        file_url: parsed.data.file_url,
        type: parsed.data.type ?? undefined,
        uploaded_at: new Date().toISOString(),
      },
    ];

    const { error } = await supabase
      .from('staff')
      .update({ documents: next })
      .eq('id', parsed.data.staffId);

    if (error) return failed(error, { action: 'addStaffDocument' });

    revalidatePath(`/staff/${parsed.data.staffId}`);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'addStaffDocument' });
  }
}

export async function removeStaffDocument(
  staffId: string,
  fileUrl: string,
): Promise<ActionResult<null>> {
  try {
    await requirePage('staff', 'edit');
    const supabase = await createClient();

    const { data: staff } = await supabase
      .from('staff')
      .select('documents')
      .eq('id', staffId)
      .maybeSingle();

    if (!staff) return fail('That staff member no longer exists.');

    const { error } = await supabase
      .from('staff')
      .update({ documents: staff.documents.filter((doc) => doc.file_url !== fileUrl) })
      .eq('id', staffId);

    if (error) return failed(error, { action: 'removeStaffDocument' });

    revalidatePath(`/staff/${staffId}`);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'removeStaffDocument' });
  }
}

export interface ActivationResult {
  staffId: string;
  name: string;
  ok: boolean;
  username?: string;
  email?: string;
  /**
   * The password just issued, for the administrator who ran the batch.
   *
   * Since 0639 it is also kept sealed in `issued_passwords` and can be revealed
   * again on the accounts screen until the person changes it. The results table
   * is still the fallback delivery channel for a school with no gateway.
   */
  password?: string;
  /** The app notification (bell + push), when it was asked for. */
  pushStatus?: 'sent' | 'failed' | 'skipped';
  pushDetail?: string;
  /** They will be asked to choose their own password at the next sign-in. */
  mustChange?: boolean;
  /**
   * Set when they were sent an OTP to choose their own password (`otp` mode).
   * There is no `password` on such a row: nobody but them will ever know it.
   */
  otp?: boolean;
  smsStatus?: 'sent' | 'failed' | 'skipped';
  smsDetail?: string;
  /**
   * Email is reported separately, and it is not a duplicate of the SMS line.
   * The two gateways are configured separately and fail separately.
   */
  emailStatus?: 'sent' | 'failed' | 'skipped';
  emailDetail?: string;
  error?: string;
  /**
   * An existing account this person appears to already have.
   *
   * Present only on the first pass, and only when nothing was created for them:
   * it is a question for the administrator, not an outcome. Answering it means
   * re-submitting with this `staffId` in `confirmLinkIds`, which links them to
   * the account below instead of minting a second one.
   */
  linkCandidate?: {
    fullName: string | null;
    email: string | null;
    /** True when they are already in THIS school — so this adds a role, not a school. */
    alreadyHere: boolean;
  };
  /** Set when this run linked them to an existing account rather than creating one. */
  linked?: boolean;
}

/**
 * Bulk-create staff logins.
 *
 * Staff have no mailbox of their own, so a login email is synthesized as
 * `{username}@{school-code}.staff.local`. The sign-in screen rebuilds the same
 * address from school code + username, so staff only ever type those two.
 *
 * Minting auth users needs the service role, so this runs behind an explicit
 * admin check rather than through RLS.
 */
export async function activateStaffAccounts(
  input: unknown,
): Promise<ActionResult<{ activated: number; results: ActivationResult[] }>> {
  const parsed = activateAccountsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can create staff logins.');
    }

    const supabase = await createClient();
    const admin = createAdminClient();

    // Read through the tenant client so RLS confirms these rows are ours.
    const { data: staffRows, error } = await supabase
      .from('staff')
      .select(
        'id, first_name, last_name, employee_no, phone, email, designation, role_id, login_enabled',
      )
      .in('id', parsed.data.staffIds);

    if (error) return failed(error, { action: 'activateStaffAccounts' });

    const codeSlug = slugify(session.school?.code ?? '');
    if (!codeSlug) return fail('This school has no code configured.');

    // Staff the administrator already agreed to link — see `confirmLinkIds`.
    const confirmed = new Set(parsed.data.confirmLinkIds ?? []);

    // The sign-in page the message points at, read off this request's host.
    const link = await loginUrl();

    /*
     * Every "does this person already have an account elsewhere" answer, in two
     * reads for the whole batch rather than two per employee. Same rules, same
     * refusals — see `prefetchLinkableAccounts`. A whole staff room activated
     * at once was two round trips per person before anything was minted.
     */
    const linkable = await prefetchLinkableAccounts(
      session.schoolId,
      (staffRows ?? []).map((staff) => ({ phone: staff.phone, email: staff.email })),
    );

    const results: ActivationResult[] = [];

    for (const staff of staffRows ?? []) {
      const name = [staff.first_name, staff.last_name].filter(Boolean).join(' ');

      if (staff.login_enabled) {
        results.push({ staffId: staff.id, name, ok: false, error: 'Already has a login' });
        continue;
      }

      const resolved = resolveStaffUsername(parsed.data.usernameSource, staff, codeSlug);
      if ('error' in resolved) {
        results.push({ staffId: staff.id, name, ok: false, error: resolved.error });
        continue;
      }

      const { username } = resolved;

      /**
       * Is this somebody who already has an account?
       *
       * Asked BEFORE minting, because minting is what makes a second identity
       * for one human. A candidate found here is reported and skipped on the
       * first pass; the administrator confirms, and the second pass links them.
       */
      const candidate = linkable.for({ phone: staff.phone, email: staff.email });

      if (candidate && !confirmed.has(staff.id)) {
        results.push({
          staffId: staff.id,
          name,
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
        // Confirmed. No password: the account already has one, and issuing a
        // second would either overwrite the one they use elsewhere or leave
        // them with two.
        const linked = await linkAccountToSchool(
          candidate.userId,
          session.schoolId,
          staff.role_id,
          'staff',
        );

        if (!linked.ok) {
          results.push({ staffId: staff.id, name, ok: false, error: linked.error });
          continue;
        }

        const { error: attachError } = await supabase
          .from('staff')
          .update({ profile_id: candidate.userId, login_enabled: true })
          .eq('id', staff.id);

        if (attachError) {
          results.push({ staffId: staff.id, name, ok: false, error: attachError.message });
          continue;
        }

        results.push({
          staffId: staff.id,
          name,
          ok: true,
          linked: true,
          email: candidate.email ?? undefined,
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
        user_metadata: { full_name: name, role: 'staff' },
      });

      if (authError || !created.user) {
        results.push({
          staffId: staff.id,
          name,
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
        full_name: name,
        phone: staff.phone,
        role: 'staff',
        role_id: staff.role_id,
        school_id: session.schoolId,
        is_active: true,
      });

      if (profileError) {
        await admin.auth.admin.deleteUser(created.user.id);
        results.push({ staffId: staff.id, name, ok: false, error: profileError.message });
        continue;
      }

      // Without this, `iam.current_staff_id()` can never resolve this employee's
      // own row back to their login — which is what leave requests (and every
      // other "my own records" scope) are keyed off.
      await admin
        .from('staff')
        .update({ username, login_enabled: true, profile_id: created.user.id })
        .eq('id', staff.id)
        .eq('school_id', session.schoolId);

      if (parsed.data.passwordMode === 'otp') {
        // No password leaves this function: the OTP is the whole handover.
        const sent = await sendSetPasswordCode({
          userId: created.user.id,
          schoolId: session.schoolId,
          schoolName: session.school?.name ?? 'School',
          portal: 'staff',
          phone: staff.phone,
          email: staff.email,
          channels: { sms: true, email: true },
          activateUrl: await activateUrl(),
        });

        // Nobody at school knows this one; see the parent desk.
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
          staffId: staff.id,
          name,
          ok: true,
          otp: true,
          username,
          email,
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

      const delivery = await deliverStaffCredentials(
        {
          schoolId: session.schoolId,
          schoolName: session.school?.name ?? 'School',
          schoolCode: session.school?.code ?? '',
          actorId: session.userId,
          link,
        },
        {
          id: staff.id,
          profileId: created.user.id,
          name,
          phone: staff.phone,
          email: staff.email,
          role: staff.designation,
        },
        username,
        password,
        { sms: parsed.data.sendSms, email: parsed.data.sendEmail, push: parsed.data.sendPush },
        'login',
        parsed.data.forceChange,
      );

      results.push({
        staffId: staff.id,
        name,
        ok: true,
        username,
        email,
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

    refresh();
    revalidatePath('/settings/users');
    return ok({ activated: results.filter((r) => r.ok).length, results });
  } catch (error) {
    return failed(error, { action: 'activateStaffAccounts' });
  }
}

/**
 * Issue a new staff password and send it.
 *
 * Not "resend": nothing can read the old password back, so the honest operation
 * is a reset. Said plainly because a school that believes it is re-sending the
 * original will not warn the teacher that the one they wrote down has stopped
 * working — and that teacher will spend a morning failing to sign in and
 * telephoning the office about it.
 *
 * ── What it never touches ──────────────────────────────────────────────────
 * The username. That string is fixed at the auth server the moment the account
 * is created, and a "reset" that also re-derived it — from an employee id the
 * school has since corrected, say — would lock the person out of the account it
 * had just handed them a password for.
 */
export async function resetStaffCredentials(
  input: unknown,
): Promise<ActionResult<{ sent: number; results: ActivationResult[] }>> {
  const parsed = resetStaffCredentialsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can reset staff passwords.');
    }

    const supabase = await createClient();
    const admin = createAdminClient();

    // Through the tenant client, so RLS confirms these rows are ours before a
    // single password is changed.
    const { data: staffRows, error } = await supabase
      .from('staff')
      .select('id, first_name, last_name, phone, email, designation, username, profile_id, login_enabled')
      .in('id', parsed.data.staffIds);

    if (error) return failed(error, { action: 'resetStaffCredentials' });

    const link = await loginUrl();
    const results: ActivationResult[] = [];

    for (const staff of staffRows ?? []) {
      const name = [staff.first_name, staff.last_name].filter(Boolean).join(' ');

      if (!staff.profile_id || !staff.username) {
        results.push({ staffId: staff.id, name, ok: false, error: 'No login has been created yet' });
        continue;
      }

      if (parsed.data.passwordMode === 'otp') {
        // The password is NOT changed. The one they have keeps working until
        // they choose a new one with this OTP.
        const sent = await sendSetPasswordCode({
          userId: staff.profile_id,
          schoolId: session.schoolId,
          schoolName: session.school?.name ?? 'School',
          portal: 'staff',
          phone: staff.phone,
          email: staff.email,
          channels: { sms: true, email: true },
          activateUrl: await activateUrl(),
        });

        results.push({
          staffId: staff.id,
          name,
          ok: true,
          otp: true,
          username: staff.username,
          smsStatus: sent.sms.status,
          smsDetail: sent.sms.detail,
          emailStatus: sent.email.status,
          emailDetail: sent.email.detail,
        });
        continue;
      }

      const password = passwordFor(parsed.data.passwordMode, parsed.data.password);

      const { error: updateError } = await admin.auth.admin.updateUserById(staff.profile_id, {
        password,
      });

      if (updateError) {
        results.push({ staffId: staff.id, name, ok: false, error: updateError.message });
        continue;
      }

      // After the update — the update's trigger clears what was stored before.
      await storeIssuedPasswords([
        {
          profileId: staff.profile_id,
          schoolId: session.schoolId,
          password,
          source: 'reset',
          mustChange: parsed.data.forceChange,
          actorId: session.userId,
        },
      ]);

      const delivery = await deliverStaffCredentials(
        {
          schoolId: session.schoolId,
          schoolName: session.school?.name ?? 'School',
          schoolCode: session.school?.code ?? '',
          actorId: session.userId,
          link,
        },
        {
          id: staff.id,
          profileId: staff.profile_id,
          name,
          phone: staff.phone,
          email: staff.email,
          role: staff.designation,
        },
        staff.username,
        password,
        { sms: parsed.data.sendSms, email: parsed.data.sendEmail, push: parsed.data.sendPush },
        'reset',
        parsed.data.forceChange,
      );

      results.push({
        staffId: staff.id,
        name,
        ok: true,
        username: staff.username,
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

    refresh();
    revalidatePath('/settings/users');
    return ok({ sent: results.filter((r) => r.ok).length, results });
  } catch (error) {
    return failed(error, { action: 'resetStaffCredentials' });
  }
}

/**
 * Shut a staff login without deleting the employee.
 *
 * Two writes, because there are two doors: `staff.login_enabled` is what the
 * activation screen shows, and `profiles.is_active` is what the middleware
 * checks on every request. Setting only the first would leave a "disabled"
 * account signing in perfectly well, which is the worst of both — the same
 * trap `setGuardianLoginEnabled` documents on the parent side.
 */
export async function setStaffLoginEnabled(
  staffId: string,
  enabled: boolean,
): Promise<ActionResult<null>> {
  const result = await setStaffLoginsEnabled({ ids: [staffId], enabled });
  if (!result.ok) return result;
  if (result.data.updated === 0) {
    return fail(
      result.data.self
        ? 'You cannot switch off your own login.'
        : 'No login has been created for them yet.',
    );
  }
  return ok(null);
}

/**
 * The same switch for a whole selection at once.
 *
 * Staff without a login are skipped and counted rather than refused, and so is
 * the administrator's own row when switching OFF — a bulk "disable everyone"
 * must not lock out the person pressing it.
 */
export async function setStaffLoginsEnabled(
  input: unknown,
): Promise<ActionResult<{ updated: number; skipped: number; self: boolean }>> {
  const parsed = setLoginsEnabledSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can change staff logins.');
    }

    const supabase = await createClient();
    const admin = createAdminClient();

    const rows: { id: string; profile_id: string | null }[] = [];
    for (let at = 0; at < parsed.data.ids.length; at += 200) {
      const { data, error } = await supabase
        .from('staff')
        .select('id, profile_id')
        .in('id', parsed.data.ids.slice(at, at + 200));
      if (error) return failed(error, { action: 'setStaffLoginsEnabled' });
      rows.push(...(data ?? []));
    }

    const self = !parsed.data.enabled && rows.some((row) => row.profile_id === session.userId);
    const targets = rows.filter(
      (row) => row.profile_id && !(self && row.profile_id === session.userId),
    );

    for (let at = 0; at < targets.length; at += 200) {
      const chunk = targets.slice(at, at + 200);

      const { error } = await admin
        .from('staff')
        .update({ login_enabled: parsed.data.enabled })
        .in('id', chunk.map((row) => row.id))
        .eq('school_id', session.schoolId);
      if (error) return failed(error, { action: 'setStaffLoginsEnabled' });

      const { error: profileError } = await admin
        .from('profiles')
        .update({ is_active: parsed.data.enabled })
        .in('id', chunk.map((row) => row.profile_id as string));
      if (profileError) return failed(profileError, { action: 'setStaffLoginsEnabled' });
    }

    refresh();
    revalidatePath('/settings/users');
    return ok({ updated: targets.length, skipped: rows.length - targets.length, self });
  } catch (error) {
    return failed(error, { action: 'setStaffLoginsEnabled' });
  }
}

/**
 * An administrator sets ONE staff member's password — typed, or made up here.
 *
 * Kept (sealed) so it can be shown again on the accounts screen until they
 * change it, and sent by whichever channels were ticked. With `forceChange`
 * they are sent to `/change-password` at the next sign-in.
 */
export async function setStaffPassword(
  input: unknown,
): Promise<ActionResult<ActivationResult>> {
  const parsed = setAccountPasswordSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('accounts', 'edit');
    if (session.role !== 'admin' && session.role !== 'super_admin') {
      return fail('Only administrators can set staff passwords.');
    }

    const supabase = await createClient();
    const { data: staff, error } = await supabase
      .from('staff')
      .select('id, first_name, last_name, phone, email, designation, username, profile_id')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (error) return failed(error, { action: 'setStaffPassword' });
    if (!staff) return fail('That staff member is no longer on the list.');
    if (!staff.profile_id) return fail('Create a login for them first.');

    const name = [staff.first_name, staff.last_name].filter(Boolean).join(' ');
    const password = parsed.data.password || generatePassword();
    const admin = createAdminClient();

    const { error: updateError } = await admin.auth.admin.updateUserById(staff.profile_id, {
      password,
    });
    if (updateError) return fail(updateError.message);

    await storeIssuedPasswords([
      {
        profileId: staff.profile_id,
        schoolId: session.schoolId,
        password,
        source: 'admin_set',
        mustChange: parsed.data.forceChange,
        actorId: session.userId,
      },
    ]);

    // Staff minted another way (the seeded admin, a linked account) have no
    // stored username; the address on their profile is what they type.
    let username = staff.username;
    if (!username) {
      const { data: profile } = await admin
        .from('profiles')
        .select('email')
        .eq('id', staff.profile_id)
        .maybeSingle();
      username = profile?.email ?? '';
    }

    const delivery = await deliverStaffCredentials(
      {
        schoolId: session.schoolId,
        schoolName: session.school?.name ?? 'School',
        schoolCode: session.school?.code ?? '',
        actorId: session.userId,
        link: await loginUrl(),
      },
      {
        id: staff.id,
        profileId: staff.profile_id,
        name,
        phone: staff.phone,
        email: staff.email,
        role: staff.designation,
      },
      username,
      password,
      { sms: parsed.data.sendSms, email: parsed.data.sendEmail, push: parsed.data.sendPush },
      'reset',
      parsed.data.forceChange,
    );

    refresh();
    revalidatePath('/settings/users');
    return ok({
      staffId: staff.id,
      name,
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
  } catch (error) {
    return failed(error, { action: 'setStaffPassword' });
  }
}
