import 'server-only';

import {
  listWhatsappTemplates,
  type WhatsappTemplate,
} from '@/lib/messaging/springedge-whatsapp-templates';
import { createAdminClient } from '@/lib/supabase/server';

export interface SharedWhatsappAccount {
  wabaId: string;
  apiKey: string;
  phoneNumberId: string | null;
  defaultTemplate: string | null;
}

/**
 * The shared WhatsApp account, if it is on Spring Edge and complete.
 *
 * Read with the admin client: the key never leaves the server, and callers
 * check who is asking (the console's `requireModule`, a school's session).
 */
export async function sharedSpringEdgeWhatsappAccount(): Promise<
  { ok: true; account: SharedWhatsappAccount } | { ok: false; error: string }
> {
  const admin = createAdminClient();
  const [{ data: whatsapp }, { data: sms }] = await Promise.all([
    admin.from('platform_integrations').select('provider, config, secrets').eq('kind', 'whatsapp').maybeSingle(),
    admin.from('platform_integrations').select('provider, secrets').eq('kind', 'sms').maybeSingle(),
  ]);
  if (!whatsapp || whatsapp.provider !== 'springedge') {
    return {
      ok: false,
      error: 'The shared WhatsApp account is not on Spring Edge. Choose Spring Edge under Master → Integrations → WhatsApp first.',
    };
  }
  const config = (whatsapp.config ?? {}) as Record<string, unknown>;
  const secrets = (whatsapp.secrets ?? {}) as Record<string, unknown>;
  const smsSecrets = (sms?.provider === 'springedge' ? sms.secrets ?? {} : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

  const wabaId = text(config.waba_id);
  const apiKey = text(secrets.access_token) ?? text(smsSecrets.api_key);
  if (!wabaId) {
    return { ok: false, error: 'Enter the Business account ID on the shared WhatsApp account first.' };
  }
  if (!apiKey) {
    return { ok: false, error: 'The shared WhatsApp account has no Spring Edge API key, and neither does the shared SMS account.' };
  }
  return {
    ok: true,
    account: {
      wabaId,
      apiKey,
      phoneNumberId: text(config.phone_number_id),
      defaultTemplate: text(config.template_name),
    },
  };
}

export type SchoolWhatsappTemplates =
  | { kind: 'shared'; templates: WhatsappTemplate[] }
  /** The school sends on a WhatsApp number of its own; its templates live there. */
  | { kind: 'own' }
  | { kind: 'unavailable'; reason: string };

/**
 * The WhatsApp templates one school can send, for its Message templates page.
 *
 * Only APPROVED ones: a school cannot change or chase the others, they are
 * written in Spring Edge's portal by the company. A school with a WhatsApp
 * account of its own does not send these at all.
 */
export async function schoolWhatsappTemplates(schoolId: string): Promise<SchoolWhatsappTemplates> {
  const admin = createAdminClient();
  const { data: own } = await admin
    .from('school_integrations')
    .select('school_id')
    .eq('school_id', schoolId)
    .eq('kind', 'whatsapp')
    .maybeSingle();
  if (own) return { kind: 'own' };

  const found = await sharedSpringEdgeWhatsappAccount();
  if (!found.ok) {
    return { kind: 'unavailable', reason: 'WhatsApp templates are not set up for your school yet.' };
  }
  const listed = await listWhatsappTemplates(found.account.wabaId, found.account.apiKey);
  if (!listed.ok) {
    return { kind: 'unavailable', reason: 'WhatsApp templates could not be loaded just now. Try again in a minute.' };
  }
  return { kind: 'shared', templates: listed.data.filter((t) => t.status === 'APPROVED') };
}
