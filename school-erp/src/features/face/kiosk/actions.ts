'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { kioskDb, kioskNotInstalled } from '@/features/face/kiosk/db';
import { newKioskToken } from '@/features/face/kiosk/token';

const PATH = '/attendance/faces/kiosks';
const FACES = '/attendance/faces';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 0646 is not on this database yet. */
const NOT_YET = 'The face kiosk needs one database update (0646) first.';

/**
 * The gate, and the same sentence for every action here.
 *
 * `requirePage(…, 'edit')` is the door; the lock is in the functions, which
 * ask `can_do('attendance', 'edit')` themselves (0646 §19). A redirect from
 * the door must leave as a redirect, never as a toast reading NEXT_REDIRECT.
 */
async function guarded<T>(
  action: string,
  run: (supabase: ReturnType<typeof kioskDb>) => Promise<ActionResult<T>>,
): Promise<ActionResult<T>> {
  try {
    await requirePage('attendance', 'edit');
    return await run(kioskDb(await createClient()));
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action });
  }
}

/** A database refusal, in the action's own words when 0646 has not run. */
function refused(error: { code?: string; message: string }, action: string) {
  if (kioskNotInstalled(error)) return fail(NOT_YET);
  return failed(error, { action });
}

function cleanName(raw: unknown): string | null {
  const name = String(raw ?? '').trim();
  return name.length >= 1 && name.length <= 60 ? name : null;
}

/**
 * Keeps the key so "Copy link" can hand it back later. Best effort: the kiosk
 * already works without it, and the office can always make a new link.
 */
async function rememberKey(
  supabase: ReturnType<typeof kioskDb>,
  kioskId: string,
  token: string,
): Promise<void> {
  const { error } = await supabase.rpc('remember_face_kiosk_key', {
    p_kiosk: kioskId,
    p_key: token,
  });
  if (error) console.error('remember_face_kiosk_key:', error.message);
}

/**
 * Sets up a face kiosk and hands back its link's key. Only the hash is stored
 * on the kiosk's row; the key goes into `face_kiosk_keys`, which no client can
 * read, so the link can be copied again from the list.
 */
export async function createFaceKiosk(input: {
  name: string;
}): Promise<ActionResult<{ token: string; id: string }>> {
  const name = cleanName(input?.name);
  if (!name) {
    return fail('Give the kiosk a name of up to 60 characters.', {
      name: ['A name of up to 60 characters'],
    });
  }

  return guarded('createFaceKiosk', async (supabase) => {
    const { token, hash } = newKioskToken();
    const { data: id, error } = await supabase.rpc('create_face_kiosk', {
      p_name: name,
      p_token_hash: hash,
    });
    if (error) return refused(error, 'createFaceKiosk');
    const kioskId = String(id);
    await rememberKey(supabase, kioskId, token);

    await recordAudit({
      action: 'create',
      entityType: 'face_kiosk',
      entityId: kioskId,
      entityLabel: name,
      after: { name },
      summary: `Set up the face kiosk “${name}”`,
    });

    revalidatePath(PATH);
    return ok({ token, id: kioskId });
  });
}

/** A new link for a kiosk. The old one stops working at once; a switched-off kiosk comes back on. */
export async function resetFaceKioskLink(
  kioskId: string,
): Promise<ActionResult<{ token: string }>> {
  if (!UUID.test(kioskId)) return fail('That kiosk could not be found.');

  return guarded('resetFaceKioskLink', async (supabase) => {
    const { token, hash } = newKioskToken();
    const { error } = await supabase.rpc('reset_face_kiosk_link', {
      p_kiosk: kioskId,
      p_token_hash: hash,
    });
    if (error) return refused(error, 'resetFaceKioskLink');
    await rememberKey(supabase, kioskId, token);

    await recordAudit({
      action: 'update',
      entityType: 'face_kiosk',
      entityId: kioskId,
      summary: 'Made a new face kiosk link; the old one no longer works',
    });

    revalidatePath(PATH);
    return ok({ token });
  });
}

/** The link again, for "Copy link". */
export async function copyFaceKioskLink(
  kioskId: string,
): Promise<ActionResult<{ token: string }>> {
  if (!UUID.test(kioskId)) return fail('That kiosk could not be found.');

  return guarded('copyFaceKioskLink', async (supabase) => {
    const { data, error } = await supabase.rpc('face_kiosk_link_key', { p_kiosk: kioskId });
    if (error) return refused(error, 'copyFaceKioskLink');
    if (typeof data !== 'string' || !data) {
      return fail(
        'This link cannot be shown again. Press “New link” once — from then on you can copy it any time.',
      );
    }
    return ok({ token: data });
  });
}

/** Switches a kiosk off. Its link stops working; its history stays. */
export async function switchOffFaceKiosk(kioskId: string): Promise<ActionResult<null>> {
  if (!UUID.test(kioskId)) return fail('That kiosk could not be found.');

  return guarded('switchOffFaceKiosk', async (supabase) => {
    const { error } = await supabase.rpc('switch_off_face_kiosk', { p_kiosk: kioskId });
    if (error) return refused(error, 'switchOffFaceKiosk');

    await recordAudit({
      action: 'delete',
      entityType: 'face_kiosk',
      entityId: kioskId,
      summary: 'Switched off a face kiosk; its link no longer works',
    });

    revalidatePath(PATH);
    return ok(null);
  });
}

/**
 * A kiosk's name, and whether it asks before an early OUT. Its link does not
 * change, so the tablet at the door keeps working.
 */
export async function updateFaceKiosk(input: {
  kioskId: string;
  name: string;
  askBeforeOut: boolean;
}): Promise<ActionResult<null>> {
  const kioskId = String(input?.kioskId ?? '');
  const name = cleanName(input?.name);
  if (!UUID.test(kioskId)) return fail('That kiosk could not be found.');
  if (!name) {
    return fail('Give the kiosk a name of up to 60 characters.', {
      name: ['A name of up to 60 characters'],
    });
  }
  const ask = input.askBeforeOut === true;

  return guarded('updateFaceKiosk', async (supabase) => {
    const { error } = await supabase.rpc('update_face_kiosk', {
      p_kiosk: kioskId,
      p_name: name,
      p_ask_before_out: ask,
    });
    if (error) return refused(error, 'updateFaceKiosk');

    await recordAudit({
      action: 'update',
      entityType: 'face_kiosk',
      entityId: kioskId,
      entityLabel: name,
      after: { name, ask_before_out: ask },
    });

    revalidatePath(PATH);
    return ok(null);
  });
}

/**
 * One face approved for two members of staff: the kiosk marks `keepId` and
 * stops looking for `skipId`. Only the kiosk changes — both faces keep working
 * on the phone and at the desk — and `restoreStaffAtKiosk` undoes it.
 */
export async function keepStaffAtKiosk(
  keepId: string,
  skipId: string,
): Promise<ActionResult<null>> {
  if (!UUID.test(keepId) || !UUID.test(skipId) || keepId === skipId) {
    return fail('Those members of staff could not be found.');
  }

  return guarded('keepStaffAtKiosk', async (supabase) => {
    // The kept one first: if the second call fails, nobody has been left out.
    const kept = await supabase.rpc('set_face_staff_option', {
      p_staff: keepId,
      p_use_kiosk: true,
    });
    const skipped = kept.error
      ? kept
      : await supabase.rpc('set_face_staff_option', { p_staff: skipId, p_use_kiosk: false });
    if (skipped.error) return refused(skipped.error, 'keepStaffAtKiosk');

    await recordAudit({
      action: 'update',
      entityType: 'face_staff_option',
      entityId: skipId,
      after: { use_kiosk: false, kept_at_kiosk: keepId },
      summary: 'Left one of two matching faces out of the face kiosk',
    });

    revalidatePath(PATH);
    revalidatePath(FACES);
    return ok(null);
  });
}

/** The kiosk looks for this member of staff again. */
export async function restoreStaffAtKiosk(staffId: string): Promise<ActionResult<null>> {
  if (!UUID.test(staffId)) return fail('That member of staff could not be found.');

  return guarded('restoreStaffAtKiosk', async (supabase) => {
    const { error } = await supabase.rpc('set_face_staff_option', {
      p_staff: staffId,
      p_use_kiosk: true,
    });
    if (error) return refused(error, 'restoreStaffAtKiosk');

    await recordAudit({
      action: 'update',
      entityType: 'face_staff_option',
      entityId: staffId,
      after: { use_kiosk: true },
      summary: 'The face kiosk looks for this member of staff again',
    });

    revalidatePath(PATH);
    revalidatePath(FACES);
    return ok(null);
  });
}
