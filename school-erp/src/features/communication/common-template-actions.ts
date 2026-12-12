'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { smsSenderPlan } from '@/lib/messaging/sms-sender';
import { createClient } from '@/lib/supabase/server';

/**
 * Take a copy of a common template, to register under the school's own header
 * (0638).
 *
 * The common wording is approved on the company header and is refused under
 * any other. A school that moved to its own header still sends the same kinds
 * of notice, so the fastest way to its own registration is the wording that is
 * already approved once: copy it, submit it on the DLT portal under its own
 * header, and enter the id it gets back.
 *
 * So the copy is a DRAFT with no DLT id. It is not offered to the composer as
 * registered until somebody enters the id, because the company's id does not
 * belong to the school's header. Carrying it across would make the copy look
 * approved and then be refused on every send.
 */
export async function copyCommonSmsTemplate(id: string): Promise<ActionResult<{ id: string }>> {
  if (!z.uuid().safeParse(id).success) return fail('That template no longer exists.');

  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const [{ data: common }, plan] = await Promise.all([
      supabase
        .from('platform_sms_templates')
        .select('name, title, body, category, audience, dlt_template_id')
        .eq('id', id)
        .eq('is_active', true)
        .maybeSingle(),
      smsSenderPlan(session.schoolId),
    ]);
    if (!common) return fail('That common template is no longer offered.');

    const note =
      `Copied from the common template “${common.name}” (approved on ` +
      `${plan.companyHeader ?? 'the company sender'} as ${common.dlt_template_id}). ` +
      `Register this wording under ${plan.header ?? 'your own sender'} and enter the DLT ID you get.`;

    // The school may already have a template by this name, its own or an
    // earlier copy. Names are unique per school (0119), so try a few.
    const names = [common.name, `${common.name} (own sender)`, `${common.name} (copy)`];
    for (const name of names) {
      const { data, error } = await supabase
        .from('communication_templates')
        .insert({
          school_id: session.schoolId,
          name,
          title: common.title,
          body: common.body,
          channel: 'sms',
          audience: common.audience,
          category: common.category,
          sender_id: plan.ownHeader,
          approval_status: 'draft',
          approval_note: note,
          dlt_template_id: null,
          is_active: true,
          created_by: session.userId,
        })
        .select('id')
        .single();

      if (!error) {
        revalidatePath('/communication/templates');
        revalidatePath('/communication');
        return ok({ id: data.id });
      }
      if (error.code !== '23505') return failed(error, { action: 'copyCommonSmsTemplate' });
    }

    return fail(
      `Your school already has templates named “${common.name}”. Rename one and copy again.`,
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'copyCommonSmsTemplate' });
  }
}
