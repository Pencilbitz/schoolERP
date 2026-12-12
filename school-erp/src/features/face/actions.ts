'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, guardedAction, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  decideFaceSchema,
  faceSettingsSchema,
  faceStaffOptionSchema,
} from '@/features/face/schema';

const PATH = '/attendance/faces';

export async function decideFaceEnrolment(input: unknown): Promise<ActionResult<null>> {
  const parsed = decideFaceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    // `view` here: 0166 requires `attendance:approve` and refuses the subject
    // whatever they hold, so the real gate is there. Asking for `approve` up
    // front would only duplicate it, less accurately.
    await requirePage('attendance', 'view');
    const supabase = await createClient();

    const { error } = await supabase.rpc('decide_face_enrolment', {
      p_enrolment: parsed.data.id,
      p_approve: parsed.data.decision === 'approved',
      p_note: parsed.data.note || null,
    });
    if (error) return failed(error, { action: 'decideFaceEnrolment' });

    revalidatePath(PATH);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'decideFaceEnrolment' });
  }
}

/**
 * Withdraw somebody's face consent, or your own.
 *
 * `staffId` omitted means "mine", which 0166 allows without any grant — a
 * consent that cannot be withdrawn by its subject was never consent.
 */
export async function withdrawFaceConsent(
  staffId?: string,
  reason?: string,
): Promise<ActionResult<{ withdrawn: number }>> {
  try {
    await requirePage('attendance', 'view');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('withdraw_face_consent', {
      p_staff: staffId ?? null,
      p_reason: reason ?? null,
    });
    if (error) return failed(error, { action: 'withdrawFaceConsent' });

    revalidatePath(PATH);
    return ok({ withdrawn: Number(data ?? 0) });
  } catch (error) {
    return failed(error, { action: 'withdrawFaceConsent' });
  }
}

export async function saveFaceSettings(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('attendance', faceSettingsSchema, input, async (values, session) => {
    const supabase = await createClient();
    const { error } = await supabase.from('face_settings').upsert(
      { school_id: session.schoolId, ...values },
      { onConflict: 'school_id' },
    );
    if (error) throw error;
    revalidatePath(PATH);
    return null;
  });
}

/**
 * Delete face data past its retention date.
 *
 * The function removes the rows and hands back the storage paths it orphaned,
 * because Postgres cannot reach the bucket. Deleting the objects is this
 * action's half of the job — a retention promise that leaves the photographs
 * behind is not a retention policy.
 */
export async function purgeFaceData(): Promise<ActionResult<{ removed: number }>> {
  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('purge_expired_face_data', {});
    if (error) return failed(error, { action: 'purgeFaceData' });

    const paths = (data ?? [])
      .map((row) => row.selfie_path)
      .filter((path): path is string => Boolean(path));

    if (paths.length > 0) {
      const { error: storageError } = await supabase.storage.from('face-captures').remove(paths);
      // The rows are already gone, so a storage failure is reported rather than
      // thrown — retrying the purge would find nothing and report zero, which
      // would read as success while the images were still there.
      if (storageError) {
        return fail(
          `${paths.length} record(s) were removed, but their images could not be deleted: ${storageError.message}`,
        );
      }
    }

    revalidatePath(PATH);
    return ok({ removed: paths.length });
  } catch (error) {
    return failed(error, { action: 'purgeFaceData' });
  }
}

/**
 * One person's face options — a browser punch (the school's setting, always,
 * or never) and whether the door kiosk looks for their face (0646).
 *
 * `set_face_staff_option` requires `attendance:edit` and is the only writer of
 * `face_staff_options`; a field left out of the input is kept as it was.
 */
export async function setFaceStaffOption(input: unknown): Promise<ActionResult<null>> {
  const parsed = faceStaffOptionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('attendance', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('set_face_staff_option', {
      p_staff: parsed.data.staff_id,
      p_web_punch: parsed.data.web_punch ?? null,
      p_use_kiosk: parsed.data.use_kiosk ?? null,
    });
    if (error) return failed(error, { action: 'setFaceStaffOption' });

    revalidatePath(PATH);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setFaceStaffOption' });
  }
}
