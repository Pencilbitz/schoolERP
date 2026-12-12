import 'server-only';

import { createAdminClient } from '@/lib/supabase/server';
import { clean, resolveSmsSender, type SmsSenderPlan } from '@/lib/messaging/sms-sender-rules';

export { resolveSmsSender, type SmsSenderPlan };

/**
 * The plan for one school, read with the service role.
 *
 * The service role because two of the three facts are on tables a school
 * cannot read: `school_integrations` and `platform_integrations` hold API
 * keys and are readable only by the platform (0146, 0309). Only the headers
 * leave this function, never the keys.
 */
export async function smsSenderPlan(schoolId: string): Promise<SmsSenderPlan> {
  const admin = createAdminClient();

  const [{ data: school }, { data: own }, { data: shared }] = await Promise.all([
    admin.from('schools').select('sms_sender_id').eq('id', schoolId).maybeSingle(),
    admin
      .from('school_integrations')
      .select('config')
      .eq('school_id', schoolId)
      .eq('kind', 'sms')
      .maybeSingle(),
    admin.from('platform_integrations').select('config').eq('kind', 'sms').maybeSingle(),
  ]);

  const ownConfig = (own?.config ?? {}) as Record<string, unknown>;
  const sharedConfig = (shared?.config ?? {}) as Record<string, unknown>;

  return resolveSmsSender({
    companyHeader: clean(sharedConfig.sender_id),
    ownHeader: school?.sms_sender_id ?? null,
    ownAccountHeader: clean(ownConfig.sender_id),
    ownAccount: Boolean(own),
  });
}

/**
 * The company default header alone, for screens that only need to name it.
 */
export async function companySmsHeader(): Promise<string | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from('platform_integrations')
    .select('config')
    .eq('kind', 'sms')
    .maybeSingle();
  return clean(((data?.config ?? {}) as Record<string, unknown>).sender_id);
}
