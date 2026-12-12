'use server';

import {
  listWhatsappTemplates,
  type WhatsappTemplate,
} from '@/lib/messaging/springedge-whatsapp-templates';
import { requireModule } from '@/lib/platform/auth';
import { sharedSpringEdgeWhatsappAccount } from './queries';

/**
 * The console's WhatsApp templates, kept on the shared Spring Edge account
 * (2026-12-09). Under the `integrations` grant, like the common SMS wording:
 * whoever may change the shared account may change what is registered on it.
 *
 * Nothing is stored here. Spring Edge (and Meta behind it) is the record, and
 * every read asks it, so a status is never stale.
 */

/** For the page: the templates, or why they cannot be read. Never the key. */
export async function loadSharedWhatsappTemplates(): Promise<
  | { ok: true; templates: WhatsappTemplate[]; wabaId: string; defaultTemplate: string | null }
  | { ok: false; error: string }
> {
  await requireModule('integrations', 'view');
  const found = await sharedSpringEdgeWhatsappAccount();
  if (!found.ok) return found;
  const listed = await listWhatsappTemplates(found.account.wabaId, found.account.apiKey);
  if (!listed.ok) return listed;
  return {
    ok: true,
    templates: listed.data,
    wabaId: found.account.wabaId,
    defaultTemplate: found.account.defaultTemplate,
  };
}
