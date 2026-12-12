'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Which header one school's SMS goes out as, set by the operator (0638).
 *
 * The same column the school edits on Settings → School profile:
 * `schools.sms_sender_id`. Null means the company sender and its common
 * templates. A value means the school's own header and its own templates.
 * Keeping both screens on one column means there is nothing to get out of step.
 *
 * Set here as well as on the profile because getting a header registered on the
 * DLT portal is usually done by the platform for the school, and the operator
 * who did it should be able to switch the school over without signing in as
 * one of its staff.
 */
const senderChoiceSchema = z
  .object({
    mode: z.enum(['company', 'own']),
    header: z.string().trim().max(11, 'Most gateways cap the sender ID at 11 characters'),
  })
  .superRefine((values, ctx) => {
    if (values.mode === 'own' && values.header.length < 3) {
      ctx.addIssue({
        code: 'custom',
        path: ['header'],
        message: 'Enter the school’s own sender ID, as registered on the DLT portal.',
      });
    }
  });

export async function setTenantSmsSender(
  schoolId: string,
  input: unknown,
): Promise<ActionResult<null>> {
  if (!z.uuid().safeParse(schoolId).success) return fail('That school no longer exists.');
  const parsed = senderChoiceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('integrations', 'edit');
    const admin = createAdminClient();

    const { data: before } = await admin
      .from('schools')
      .select('name, sms_sender_id')
      .eq('id', schoolId)
      .maybeSingle();
    if (!before) return fail('That school no longer exists.');

    const next = parsed.data.mode === 'own' ? parsed.data.header : null;

    const { error } = await admin
      .from('schools')
      .update({ sms_sender_id: next })
      .eq('id', schoolId);
    if (error) return failed(error, { action: 'setTenantSmsSender' });

    await recordAudit({
      action: 'update',
      entityType: 'school',
      entityId: schoolId,
      entityLabel: before.name,
      before: { sms_sender_id: before.sms_sender_id },
      after: { sms_sender_id: next },
      summary: next
        ? `SMS sender set to the school's own header ${next} · by platform`
        : 'SMS sender set to the company sender · by platform',
      schoolId,
    });

    revalidatePath(`/master/tenants/${schoolId}/integrations`);
    revalidatePath('/master/integrations', 'layout');
    revalidatePath('/settings/school-profile');
    revalidatePath('/communication', 'layout');
    return ok(null);
  } catch (error) {
    // A denied grant is a redirect from requireModule. Let it out.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setTenantSmsSender' });
  }
}
