'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { sendWhatsapp } from '@/lib/messaging/send';
import { whatsappFailureHelp } from '@/lib/messaging/whatsapp-errors';
import { whatsappMediaKind } from '@/lib/messaging/whatsapp';
import { keepInboundMedia, sendLink, WHATSAPP_MEDIA_BUCKET } from '@/lib/messaging/whatsapp-media';
import { createAdminClient, createClient } from '@/lib/supabase/server';

/**
 * A reply typed on /communication/whatsapp (2026-12-09).
 *
 * WhatsApp carries plain text only within 24 hours of the parent's last
 * message to the school; after that only an approved template goes. So the
 * reply is allowed when, and only when, this school holds a message from that
 * number newer than 24 hours — checked here, not just greyed out on screen.
 *
 * It is sent through `sendWhatsapp` like every other message, so it lands in
 * `message_log` and the conversation shows it with its ticks, and the webhook
 * updates it to delivered and read.
 */

/** WhatsApp's window, less a minute so a reply typed at 23:59:59 is not refused. */
const WINDOW_MS = 24 * 60 * 60 * 1000 - 60_000;

const replySchema = z.object({
  /** The conversation's key: the number's last ten digits. */
  to: z.string().regex(/^\d{10}$/, 'Not a conversation'),
  body: z.string().trim().min(1, 'Write a reply').max(4096, 'At most 4096 characters'),
});

export async function replyOnWhatsapp(input: unknown): Promise<ActionResult<{ status: string }>> {
  const parsed = replySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    // The parent's latest message to this school. Read under the person's own
    // session, so RLS decides whether they may see the conversation at all.
    const { data: last, error } = await supabase
      .from('whatsapp_inbound')
      .select('id, from_number, received_at')
      .eq('school_id', session.schoolId)
      .like('from_number', `%${parsed.data.to}`)
      .order('received_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return fail(`Could not check the conversation: ${error.message}`);

    if (!last || Date.now() - new Date(last.received_at).getTime() > WINDOW_MS) {
      return fail(
        'The 24-hour reply window is closed. WhatsApp only allows an approved template until the parent writes again — send one from New Message.',
      );
    }

    const outcome = await sendWhatsapp(
      {
        schoolId: session.schoolId,
        actorId: session.profile.id,
        purpose: 'communication.whatsapp_reply',
        entityType: 'whatsapp_inbound',
        entityId: last.id,
      },
      last.from_number,
      parsed.data.body,
      { freeForm: true },
    );

    revalidatePath('/communication/whatsapp');

    // The office is talking with them: their next message is part of this
    // conversation, not a new one that should be met with the menu (0665).
    if (outcome.status === 'sent') {
      await createAdminClient()
        .from('whatsapp_desk')
        .update({ updated_at: new Date().toISOString() })
        .eq('from_number', last.from_number)
        .eq('school_id', session.schoolId)
        .eq('stage', 'chatting');
    }

    if (outcome.status !== 'sent') {
      const help = whatsappFailureHelp(outcome.detail);
      return fail(help ? `${help} (${outcome.detail})` : outcome.detail);
    }
    return ok({ status: outcome.status });
  } catch (caught) {
    if (isRedirectError(caught)) throw caught;
    return fail(caught instanceof Error ? caught.message : 'The reply could not be sent.');
  }
}

/**
 * The school's switch for the WhatsApp ticket menu (0665): once a parent's
 * chat is matched to this school, offer "Raise a ticket" or "Message the
 * office", and file tickets in the helpdesk from the answers.
 *
 * Written with the service role after the permission check: `school_settings`
 * is the administrators' table, and this one column is the messaging team's.
 */
export async function setWhatsappTicketMenu(input: unknown): Promise<ActionResult<{ enabled: boolean }>> {
  const parsed = z.object({ enabled: z.boolean() }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication', 'edit');
    const admin = createAdminClient();
    const { error } = await admin
      .from('school_settings')
      .update({ whatsapp_ticket_menu: parsed.data.enabled })
      .eq('school_id', session.schoolId);
    if (error) return fail(`Could not save the setting: ${error.message}`);
    revalidatePath('/communication/whatsapp');
    return ok({ enabled: parsed.data.enabled });
  } catch (caught) {
    if (isRedirectError(caught)) throw caught;
    return fail(caught instanceof Error ? caught.message : 'The setting could not be saved.');
  }
}

const fileSchema = z.object({
  to: z.string().regex(/^\d{10}$/, 'Not a conversation'),
  /** Where the browser put it: `<school>/out/<random>-<name>`. */
  path: z.string().min(1),
  name: z.string().min(1).max(240),
  mime: z.string().max(120).nullable(),
  size: z.number().int().nonnegative().max(100 * 1024 * 1024, 'At most 100 MB'),
  caption: z.string().trim().max(1024).default(''),
});

/**
 * A file sent from /communication/whatsapp (0680): a photo, PDF, voice note or
 * video the browser has already put in the school's `out/` folder. Same
 * 24-hour rule as a typed reply; WhatsApp fetches it from a week-long signed
 * link.
 */
export async function sendWhatsappFile(input: unknown): Promise<ActionResult<{ status: string }>> {
  const parsed = fileSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;

  try {
    const session = await requirePage('communication', 'edit');
    if (!v.path.startsWith(`${session.schoolId}/out/`)) return fail('That file does not belong to this school.');
    const supabase = await createClient();

    const { data: last, error } = await supabase
      .from('whatsapp_inbound')
      .select('id, from_number, received_at')
      .eq('school_id', session.schoolId)
      .like('from_number', `%${v.to}`)
      .order('received_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return fail(`Could not check the conversation: ${error.message}`);
    if (!last || Date.now() - new Date(last.received_at).getTime() > WINDOW_MS) {
      return fail('The 24-hour reply window is closed. WhatsApp only allows an approved template until the parent writes again.');
    }

    const admin = createAdminClient();
    const link = await sendLink(admin, WHATSAPP_MEDIA_BUCKET, v.path);
    if (!link) return fail('The file could not be prepared for sending. Please try again.');

    const kind = whatsappMediaKind(v.mime, v.size);
    const outcome = await sendWhatsapp(
      {
        schoolId: session.schoolId,
        actorId: session.profile.id,
        purpose: 'communication.whatsapp_reply',
        entityType: 'whatsapp_inbound',
        entityId: last.id,
      },
      last.from_number,
      v.caption,
      { freeForm: true, media: { kind, link, filename: v.name, label: v.name } },
    );

    revalidatePath('/communication/whatsapp');
    if (outcome.status !== 'sent') {
      const help = whatsappFailureHelp(outcome.detail);
      return fail(help ? `${help} (${outcome.detail})` : outcome.detail);
    }
    await admin
      .from('whatsapp_desk')
      .update({ updated_at: new Date().toISOString() })
      .eq('from_number', last.from_number)
      .eq('school_id', session.schoolId)
      .eq('stage', 'chatting');
    return ok({ status: outcome.status });
  } catch (caught) {
    if (isRedirectError(caught)) throw caught;
    return fail(caught instanceof Error ? caught.message : 'The file could not be sent.');
  }
}

/**
 * "Try again" on a parent's file that could not be fetched from Spring Edge
 * (0680): asks for it once more, so a file stuck before downloads worked can
 * still be opened once Spring Edge allows it (WhatsApp keeps files ~7 days).
 */
export async function refetchWhatsappFile(input: unknown): Promise<ActionResult<{ ok: boolean }>> {
  const parsed = z.object({ id: z.string().uuid() }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication', 'view');
    const admin = createAdminClient();
    const { data: row, error } = await admin
      .from('whatsapp_inbound')
      .select('id, school_id, message_type, media_id, media, phone_number_id')
      .eq('id', parsed.data.id)
      .eq('school_id', session.schoolId)
      .maybeSingle();
    if (error) return fail(`Could not find the file: ${error.message}`);
    if (!row) return fail('That message is not in this school.');

    const path = await keepInboundMedia(admin, {
      id: row.id,
      schoolId: row.school_id,
      type: row.message_type,
      mediaId: row.media_id,
      media: (row.media ?? null) as Record<string, unknown> | null,
      phoneNumberId: row.phone_number_id,
    });
    revalidatePath('/communication/whatsapp');
    if (!path) return fail('Still not available — Spring Edge has not sent us the file. Ask the parent to send it again, or try later.');
    return ok({ ok: true });
  } catch (caught) {
    if (isRedirectError(caught)) throw caught;
    return fail(caught instanceof Error ? caught.message : 'The file could not be fetched.');
  }
}
