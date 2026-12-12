'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import {
  addLicenseNoteSchema,
  changeLicenseStatusSchema,
  issueLicenseSchema,
  updateLicenseSchema,
} from '@/features/platform/licenses/schema';
import type { LicenseEventKind } from '@/features/platform/licenses/types';

/**
 * Licence mutations.
 *
 * ── Every change writes an event ──────────────────────────────────────────
 * "When was this suspended, and by whom" is the entire reason anybody opens a
 * licence record, and a status column answers only the first half of it badly.
 * So each action below appends to `platform_license_events` in the same breath
 * as it changes the row. The event is written AFTER the update succeeds — a
 * history entry for a change that was refused is worse than none.
 */

function revalidateLicenses() {
  revalidatePath('/master/licenses');
  revalidatePath('/master/tenants');
}

function nullIfBlank(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

async function recordEvent(
  licenseId: string,
  kind: LicenseEventKind,
  detail: string | null,
  actorId: string | null,
) {
  const admin = createAdminClient();
  await admin
    .from('platform_license_events')
    .insert({ license_id: licenseId, kind, detail, actor_id: actorId });
}

export async function issueLicense(input: unknown): Promise<ActionResult<{ id: string; key: string }>> {
  const parsed = issueLicenseSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('licenses', 'create');
  } catch {
    return fail('You do not have permission to issue a licence.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  // The key is minted by the database, from an alphabet with no character that
  // is misread down a phone line.
  const { data: key, error: keyError } = await admin.rpc('mint_license_key');
  if (keyError || !key) {
    return failed(keyError ?? new Error('no key'), {
      action: 'issueLicense',
      table: 'platform_licenses',
    });
  }

  const { data, error } = await admin
    .from('platform_licenses')
    .insert({
      school_id: v.schoolId,
      license_key: key,
      seats: v.seats,
      over_seat_policy: v.overSeatPolicy,
      expires_on: nullIfBlank(v.expiresOn),
      grace_days: v.graceDays,
      notes: nullIfBlank(v.notes),
      issued_by: operator.operatorId,
    })
    .select('id')
    .single();

  // The unique index refusing a second live licence arrives here.
  if (error) return failed(error, { action: 'issueLicense', table: 'platform_licenses' });

  await recordEvent(
    data.id,
    'issued',
    `${v.seats} seats${v.expiresOn ? `, expiring ${v.expiresOn}` : ', no expiry'}`,
    operator.operatorId,
  );

  revalidateLicenses();
  return ok({ id: data.id, key });
}

export async function updateLicense(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateLicenseSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('licenses', 'edit');
  } catch {
    return fail('You do not have permission to change a licence.');
  }

  const v = parsed.data;
  const admin = createAdminClient();

  // Read first, so the event can say what actually changed rather than what was
  // submitted — "seats changed" with no numbers is not a history.
  const { data: before } = await admin
    .from('platform_licenses')
    .select('seats, expires_on')
    .eq('id', v.id)
    .maybeSingle();

  const { error } = await admin
    .from('platform_licenses')
    .update({
      seats: v.seats,
      over_seat_policy: v.overSeatPolicy,
      expires_on: nullIfBlank(v.expiresOn),
      grace_days: v.graceDays,
      notes: nullIfBlank(v.notes),
    })
    .eq('id', v.id);

  if (error) return failed(error, { action: 'updateLicense', table: 'platform_licenses' });

  if (before && before.seats !== v.seats) {
    await recordEvent(
      v.id,
      'seats_changed',
      `${before.seats} → ${v.seats}`,
      operator.operatorId,
    );
  }
  const newExpiry = nullIfBlank(v.expiresOn);
  if (before && before.expires_on !== newExpiry) {
    await recordEvent(
      v.id,
      'renewed',
      `${before.expires_on ?? 'no expiry'} → ${newExpiry ?? 'no expiry'}`,
      operator.operatorId,
    );
  }

  revalidateLicenses();
  return ok(null);
}

export async function changeLicenseStatus(input: unknown): Promise<ActionResult<null>> {
  const parsed = changeLicenseStatusSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('licenses', 'edit');
  } catch {
    return fail('You do not have permission to change a licence.');
  }

  const { id, action, reason } = parsed.data;
  const admin = createAdminClient();

  const status =
    action === 'suspend' ? 'suspended' : action === 'resume' ? 'active' : 'revoked';

  const { error } = await admin
    .from('platform_licenses')
    .update({ status })
    .eq('id', id);

  if (error) {
    return failed(error, { action: 'changeLicenseStatus', table: 'platform_licenses' });
  }

  await recordEvent(
    id,
    action === 'suspend' ? 'suspended' : action === 'resume' ? 'resumed' : 'revoked',
    nullIfBlank(reason),
    operator.operatorId,
  );

  revalidateLicenses();
  return ok(null);
}

export async function addLicenseNote(input: unknown): Promise<ActionResult<null>> {
  const parsed = addLicenseNoteSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  let operator;
  try {
    operator = await requireModule('licenses', 'edit');
  } catch {
    return fail('You do not have permission to change a licence.');
  }

  await recordEvent(parsed.data.id, 'note', parsed.data.note, operator.operatorId);

  revalidateLicenses();
  return ok(null);
}
