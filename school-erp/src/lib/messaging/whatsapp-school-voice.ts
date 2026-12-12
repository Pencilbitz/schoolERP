import 'server-only';

import { sendWhatsapp } from '@/lib/messaging/send';

/**
 * One plain-text WhatsApp to a parent, sent as their school and logged in its
 * `message_log`, so the school's inbox shows what the parent was told.
 *
 * Plain text is allowed only inside the 24 hours after the parent's own last
 * message; callers answer a message that just arrived, or check first.
 */
export function schoolWhatsappVoice(
  schoolId: string,
  to: string,
  purpose = 'whatsapp.desk',
  entity: { type: string; id: string } | null = null,
): (text: string) => Promise<void> {
  return async (text) => {
    const outcome = await sendWhatsapp(
      { schoolId, purpose, entityType: entity?.type ?? null, entityId: entity?.id ?? null },
      to,
      text,
      { freeForm: true },
    );
    if (outcome.status !== 'sent') {
      console.error(`WhatsApp ${purpose} to …${to.slice(-4)} was not sent: ${outcome.detail}`);
    }
  };
}
