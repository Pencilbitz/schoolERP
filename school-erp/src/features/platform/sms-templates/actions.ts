'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, invalid, isRedirectError, ok, refusal, type ActionResult } from '@/lib/actions/result';
import { requireModule } from '@/lib/platform/auth';
import { createAdminClient } from '@/lib/supabase/server';
import { platformSmsTemplateSchema } from '@/features/platform/sms-templates/schema';

/**
 * The console's writes to the common SMS wording (0638).
 *
 * Under the `integrations` grant because this wording belongs to the shared
 * SMS account: it is registered on that account's header, and whoever may
 * change the header may change what is registered on it. The grant is checked
 * again here. Hiding a button is not a control.
 *
 * The admin client because the console plane is in no tenant. RLS on the table
 * says the same thing (`iam.is_platform_operator()`), but the operator session
 * is established by `requireModule`, not by a tenant JWT claim.
 */

function revalidateCommon() {
  revalidatePath('/master/integrations/sms-templates');
  revalidatePath('/master/integrations');
  // Every school's composer and templates page lists these.
  revalidatePath('/communication', 'layout');
}

const idSchema = z.uuid();

const DUPLICATE_NAME = 'A common template with that name already exists. Give this one another name.';

export async function createPlatformSmsTemplate(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = platformSmsTemplateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('integrations', 'edit');
    const admin = createAdminClient();

    const { data, error } = await admin
      .from('platform_sms_templates')
      .insert(parsed.data)
      .select('id')
      .single();
    if (error) {
      return error.code === '23505'
        ? refusal(error, DUPLICATE_NAME, { action: 'createPlatformSmsTemplate' })
        : failed(error, { action: 'createPlatformSmsTemplate' });
    }

    revalidateCommon();
    return ok({ id: data.id });
  } catch (error) {
    // A denied grant is a redirect from requireModule. Let it out.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createPlatformSmsTemplate' });
  }
}

export async function updatePlatformSmsTemplate(
  id: string,
  input: unknown,
): Promise<ActionResult<null>> {
  if (!idSchema.safeParse(id).success) return fail('That template no longer exists.');
  const parsed = platformSmsTemplateSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requireModule('integrations', 'edit');
    const admin = createAdminClient();

    const { error } = await admin
      .from('platform_sms_templates')
      .update(parsed.data)
      .eq('id', id);
    if (error) {
      return error.code === '23505'
        ? refusal(error, DUPLICATE_NAME, { action: 'updatePlatformSmsTemplate' })
        : failed(error, { action: 'updatePlatformSmsTemplate' });
    }

    revalidateCommon();
    return ok(null);
  } catch (error) {
    // A denied grant is a redirect from requireModule. Let it out.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updatePlatformSmsTemplate' });
  }
}

/**
 * Removing wording from every school's picker.
 *
 * Campaigns already sent from it are untouched: the composer copied the words
 * and the DLT id onto the campaign, and nothing points back here.
 */
export async function deletePlatformSmsTemplate(id: string): Promise<ActionResult<null>> {
  if (!idSchema.safeParse(id).success) return fail('That template no longer exists.');

  try {
    await requireModule('integrations', 'delete');
    const admin = createAdminClient();

    const { error } = await admin.from('platform_sms_templates').delete().eq('id', id);
    if (error) return failed(error, { action: 'deletePlatformSmsTemplate' });

    revalidateCommon();
    return ok(null);
  } catch (error) {
    // A denied grant is a redirect from requireModule. Let it out.
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deletePlatformSmsTemplate' });
  }
}
