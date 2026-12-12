import { NextResponse } from 'next/server';

import {
  readWhatsappWebhook,
  verifyWhatsappSignature,
  whatsappOutcome,
  whatsappTime,
} from '@/lib/messaging/springedge-whatsapp';
import { converse, knownSchool, sharedWhatsappSpeaker, startSchoolSwitch } from '@/lib/messaging/whatsapp-routing';
import { deskConverse } from '@/lib/messaging/whatsapp-desk';
import { schoolWhatsappVoice } from '@/lib/messaging/whatsapp-school-voice';
import { notifyTicketRaised } from '@/features/helpdesk/notify';
import { attachInboundToTicket, keepInboundMedia } from '@/lib/messaging/whatsapp-media';
import { MEDIA_TYPES } from '@/lib/messaging/springedge-whatsapp';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Where Spring Edge says what happened to a WhatsApp message (2026-12-09).
 *
 *   POST /api/messaging/springedge-whatsapp
 *   X-Hub-Signature-256: sha256=<HMAC-SHA256 of the raw body>
 *   { "object": "whatsapp_business_account", "entry": [ … "statuses": [ … ] ] }
 *
 * Meta's webhook format, which Spring Edge passes through. Set this URL as the
 * webhook on the Spring Edge account, and paste the account's signing secret
 * into the WhatsApp integration ("Webhook signing secret"), on the shared
 * account or on the school's own.
 *
 * ── What it records ─────────────────────────────────────────────────────────
 *   delivered, read   `delivered_at` (WhatsApp's own time); status stays `sent`
 *   failed            `status = 'failed'` and Meta's reason in `error`
 *   sent              nothing — the row already says so
 *
 * The same writes, with the same guards, as the SMS report route and the
 * sweep in `springedge-poll.ts`: only a row still `sent` is changed, so a
 * report arriving twice, or after the sweep, repeats nothing.
 *
 * `read` also stamps `read_at` (0660), so the screen can tell read from
 * merely delivered.
 *
 * ── Parents' messages ───────────────────────────────────────────────────────
 * Kept in `whatsapp_inbound` (0660) for /communication/whatsapp, filed under
 * ONE school — the one `whatsapp-routing.ts` finds, silently where it can and
 * by asking the parent (school name, then the registered mobile number as
 * verification) where it cannot. Until then a message has no school and no
 * school can read it (0661).
 *
 * ── Which secret ────────────────────────────────────────────────────────────
 * The body names the phone number id it is about. The secret is looked for on
 * every Spring Edge WhatsApp integration with that id (school or shared), plus
 * `SPRINGEDGE_WHATSAPP_WEBHOOK_SECRET` if set. Reading the id from a body not
 * yet verified only chooses which secrets to TRY; nothing is trusted or written
 * until one of them matches.
 *
 * ── Status codes ────────────────────────────────────────────────────────────
 *   200  understood, including events deliberately ignored
 *   400  not JSON
 *   401  the signature did not match
 *   500  we failed to record something. Spring Edge retries after 1, 5 and 15 minutes.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A week, like the SMS route: `message_log` is partitioned by month (0424). */
const LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;

type Admin = ReturnType<typeof createAdminClient>;

async function secretsFor(admin: Admin, phoneNumberIds: string[]): Promise<string[]> {
  const found: string[] = [];
  const fromEnv = process.env.SPRINGEDGE_WHATSAPP_WEBHOOK_SECRET?.trim();
  if (fromEnv) found.push(fromEnv);
  if (phoneNumberIds.length === 0) return found;

  const [own, shared] = await Promise.all([
    admin
      .from('school_integrations')
      .select('secrets')
      .eq('kind', 'whatsapp')
      .eq('provider', 'springedge')
      .in('config->>phone_number_id', phoneNumberIds),
    admin
      .from('platform_integrations')
      .select('secrets')
      .eq('kind', 'whatsapp')
      .eq('provider', 'springedge')
      .in('config->>phone_number_id', phoneNumberIds),
  ]);
  for (const row of [...(own.data ?? []), ...(shared.data ?? [])]) {
    const secret = (row.secrets as Record<string, unknown> | null)?.webhook_secret;
    if (typeof secret === 'string' && secret.trim()) found.push(secret.trim());
  }
  return found;
}

export async function POST(request: Request): Promise<NextResponse> {
  const raw = await request.text();
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: 'Not JSON' }, { status: 400 });
  }

  const admin = createAdminClient();
  const { phoneNumberIds, statuses, messages } = readWhatsappWebhook(payload);
  const secrets = await secretsFor(admin, phoneNumberIds);

  if (!verifyWhatsappSignature(raw, request.headers.get('x-hub-signature-256'), secrets)) {
    return NextResponse.json({ ok: false, error: 'Bad signature' }, { status: 401 });
  }

  const now = new Date();
  const since = new Date(now.getTime() - LOOKBACK_MS).toISOString();
  let recorded = 0;
  let failedWrite = false;

  for (const event of statuses) {
    const outcome = whatsappOutcome(event.status, event.reason);
    if (outcome.kind === 'pending') continue;

    const base = admin.from('message_log');
    const query =
      outcome.kind === 'delivered'
        ? base
            .update({ delivered_at: whatsappTime(event.timestamp, now) ?? now.toISOString() })
            .is('delivered_at', null)
        : base.update({ status: 'failed', error: outcome.detail });

    const { data, error } = await query
      .eq('channel', 'whatsapp')
      .eq('provider', 'springedge')
      .eq('provider_ref', event.id)
      .eq('status', 'sent')
      .gte('created_at', since)
      .select('id');

    // A failure is worth a retry; a missed tick is not, as on the SMS route.
    if (error && outcome.kind === 'failed') failedWrite = true;
    recorded += data?.length ?? 0;

    // Read: the blue tick, separately from delivered. Best effort.
    if (event.status.trim().toLowerCase() === 'read') {
      await admin
        .from('message_log')
        .update({ read_at: whatsappTime(event.timestamp, now) ?? now.toISOString() })
        .eq('channel', 'whatsapp')
        .eq('provider', 'springedge')
        .eq('provider_ref', event.id)
        .is('read_at', null)
        .gte('created_at', since);
    }
  }

  let stored = 0;
  const speaker = messages.length > 0 ? await sharedWhatsappSpeaker(admin) : null;
  for (const message of messages) {
    const schoolId = await knownSchool(admin, message, now);
    const { data: inserted, error } = await admin
      .from('whatsapp_inbound')
      .upsert(
        {
          school_id: schoolId,
          wa_message_id: message.id,
          from_number: message.from,
          contact_name: message.contactName,
          message_type: message.type,
          body: message.body,
          media_id: message.mediaId,
          media: (message.media ?? null) as never,
          in_reply_to: message.inReplyTo,
          phone_number_id: message.phoneNumberId,
          received_at: whatsappTime(message.timestamp, now) ?? now.toISOString(),
        },
        { onConflict: 'wa_message_id', ignoreDuplicates: true },
      )
      .select('id');
    // A parent's message lost is worth Spring Edge's retry.
    if (error) {
      failedWrite = true;
      continue;
    }
    // Empty: a retry of a message already stored, and already answered.
    if (!inserted || inserted.length === 0) continue;
    stored += 1;

    // A photo, document, voice note or video: copied into our storage now,
    // while WhatsApp still has it (0680).
    if (MEDIA_TYPES.has(message.type)) {
      await keepInboundMedia(admin, {
        id: inserted[0].id,
        schoolId,
        type: message.type,
        mediaId: message.mediaId,
        media: message.media,
        phoneNumberId: message.phoneNumberId,
      });
    }

    // No school yet, on the shared number: ask the parent.
    let school = schoolId;
    let connected = false;
    if (!schoolId && speaker && message.phoneNumberId === speaker.sharedNumber) {
      try {
        const { assigned } = await converse(admin, message, now, speaker.say(message.from, message.phoneNumberId));
        if (assigned) {
          school = assigned;
          connected = true;
        }
      } catch (caught) {
        console.error('WhatsApp routing failed', caught);
      }
    }

    // A school's parent: its menu, and raising a ticket (0665), when the
    // school offers them. Otherwise the message simply waits in its inbox.
    if (school) {
      try {
        await deskConverse(
          admin,
          school,
          { ...message, inboundId: inserted[0].id },
          now,
          {
            // Only on the shared number: a school's own number is that school's.
            switchSchool: speaker && message.phoneNumberId === speaker.sharedNumber
              ? () => startSchoolSwitch(admin, message.from, now, speaker.say(message.from, message.phoneNumberId ?? undefined))
              : undefined,
            attach: (ticketId, inboundIds, uploadedBy) =>
              attachInboundToTicket(admin, { schoolId: school, ticketId, inboundIds, uploadedBy }),
            say: schoolWhatsappVoice(school, message.from, 'whatsapp.desk', {
              type: 'whatsapp_inbound',
              id: inserted[0].id,
            }),
            raised: (ticket) => notifyTicketRaised({ ...ticket, assignedTo: null }),
          },
          { connected },
        );
      } catch (caught) {
        console.error('WhatsApp ticket menu failed', caught);
      }
    }
  }

  if (failedWrite) {
    return NextResponse.json({ ok: false, error: 'Could not record it' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, recorded, stored });
}
