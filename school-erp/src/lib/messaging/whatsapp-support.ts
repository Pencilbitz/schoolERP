import 'server-only';

import type { createAdminClient } from '@/lib/supabase/server';
import { sendWhatsapp as sendViaProvider } from '@/lib/messaging/whatsapp';
import { ROUTING_COMPANY, ROUTING_PRODUCT, sharedWhatsappAccount } from '@/lib/messaging/whatsapp-routing';

/**
 * A parent talking to SchoolDemo's own support team on WhatsApp (0666).
 *
 * The conversation is a ticket on the platform support desk (0622), which
 * EduOrbiq's team works from the CRM (SchoolDemo → Support). One open ticket
 * per WhatsApp number: asking again while one is open carries on with it.
 *
 *   • Opening it writes an INTERNAL note addressed to the team with who is
 *     asking: the parent, their number, their school and their children.
 *   • The parent's messages are added as the customer's (`from_school`), which
 *     the desk's own trigger uses to run the reply clock and reopen a ticket.
 *   • A reply the team writes — never an internal note — is sent to the chat on
 *     the shared number, inside WhatsApp's 24 hours, and the message records
 *     whether it went (`whatsapp_status`, `whatsapp_error`).
 */

type Admin = ReturnType<typeof createAdminClient>;

const WINDOW_MS = 24 * 60 * 60 * 1000 - 60_000;
const SIGN_OFF = `\n\n— *${ROUTING_PRODUCT}* Support, ${ROUTING_COMPANY}`;

export const SUPPORT_TEXT = {
  connected: (reference: string | null) =>
    `🛟 *You are now talking to the ${ROUTING_PRODUCT} support team* (${ROUTING_COMPANY}).${reference ? `\nYour request number: *${reference}*` : ''}\n\n👉 Please tell us the problem — for example: cannot log in, the app is not opening, or something is not working.\n\nOur team will reply to you here. Type *MENU* to go back to your school.`,
  resumed: (reference: string | null) =>
    `🛟 You are talking to the ${ROUTING_PRODUCT} support team${reference ? ` (request *${reference}*)` : ''}.\n👉 Please type your message. Our team will reply here.\n\nType *MENU* to go back to your school.`,
  reply: (author: string | null, body: string) =>
    `🛟 *${ROUTING_PRODUCT} Support*${author ? ` — ${author}` : ''}\n\n${body}${SIGN_OFF}`,
};


export interface SupportRequester {
  schoolId: string;
  from: string;
  name: string | null;
  /** Lines of who is asking, for the team's note. */
  details: string[];
}

/** The open ticket for this number, or a new one with the team's note. */
export async function openSupportChat(
  admin: Admin,
  who: SupportRequester,
): Promise<{ ticketId: string; reference: string | null; reused: boolean } | null> {
  const { data: open } = await admin
    .from('platform_support_tickets')
    .select('id, reference, status')
    .eq('whatsapp_number', who.from)
    .in('status', ['open', 'pending'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (open) return { ticketId: open.id, reference: open.reference, reused: true };

  const { data: reference } = await admin.rpc('billing_next_number', { p_kind: 'ticket', p_fy: null });
  const { data: school } = await admin.from('schools').select('name').eq('id', who.schoolId).maybeSingle();
  const phone = `+${who.from.replace(/\D/g, '')}`;

  const { data: ticket, error } = await admin
    .from('platform_support_tickets')
    .insert({
      reference: (reference as string | null) ?? null,
      school_id: who.schoolId,
      subject: `WhatsApp: ${who.name ?? phone}${school?.name ? ` (${school.name})` : ''}`,
      category: 'technical',
      priority: 'normal',
      status: 'open',
      requester_name: who.name,
      requester_phone: phone,
      source: 'whatsapp',
      whatsapp_number: who.from,
    })
    .select('id, reference')
    .single();
  if (error || !ticket) {
    console.error('WhatsApp support ticket could not be opened', error?.message);
    return null;
  }

  await admin.from('platform_support_messages').insert({
    ticket_id: ticket.id,
    body: [
      `📣 ${ROUTING_COMPANY} support team — a support request came in on WhatsApp.`,
      '',
      ...who.details,
      '',
      'Their messages appear below. Replies (not internal notes) are sent to their WhatsApp.',
    ].join('\n'),
    is_internal: true,
    from_school: false,
    author_name: 'SchoolDemo WhatsApp',
    // A note to ourselves is not news for the CRM's bell; the parent's first
    // message is.
    crm_notified_at: new Date().toISOString(),
  });

  return { ticketId: ticket.id, reference: ticket.reference, reused: false };
}

/** A message from the parent, added to their ticket as the customer's. */
export async function addSupportMessage(
  admin: Admin,
  ticketId: string,
  body: string,
  authorName: string | null,
): Promise<void> {
  await admin.from('platform_support_messages').insert({
    ticket_id: ticketId,
    body,
    is_internal: false,
    from_school: true,
    author_name: authorName ?? 'Parent (WhatsApp)',
  });
}

/**
 * Send one of the team's replies to the parent's WhatsApp, if the ticket came
 * from there, and record what happened. Never throws.
 */
export async function sendSupportReply(admin: Admin, messageId: string): Promise<void> {
  try {
    const { data: message } = await admin
      .from('platform_support_messages')
      .select('id, ticket_id, body, is_internal, from_school, author_name')
      .eq('id', messageId)
      .maybeSingle();
    if (!message || message.is_internal || message.from_school) return;

    const { data: ticket } = await admin
      .from('platform_support_tickets')
      .select('whatsapp_number')
      .eq('id', message.ticket_id)
      .maybeSingle();
    const to = ticket?.whatsapp_number;
    if (!to) return;

    const mark = (status: 'sent' | 'failed' | 'skipped', error: string | null = null) =>
      admin.from('platform_support_messages').update({ whatsapp_status: status, whatsapp_error: error }).eq('id', message.id);

    const since = new Date(Date.now() - WINDOW_MS).toISOString();
    const { data: recent } = await admin
      .from('whatsapp_inbound')
      .select('id')
      .eq('from_number', to)
      .gte('received_at', since)
      .limit(1);
    if (!recent || recent.length === 0) {
      await mark(
        'skipped',
        'Held: the parent last wrote more than 24 hours ago, and WhatsApp then allows only an approved template. It is sent as soon as they message again.',
      );
      return;
    }

    const account = await sharedWhatsappAccount(admin);
    if (!account) {
      await mark('skipped', 'The shared WhatsApp account is not set up.');
      return;
    }
    const result = await sendViaProvider({
      provider: account.provider,
      phoneNumberId: account.sharedNumber,
      accessToken: account.key,
      to,
      body: SUPPORT_TEXT.reply(message.author_name, message.body),
      idempotencyKey: `support-${message.id}`,
    });
    await mark(result.ok ? 'sent' : 'failed', result.ok ? null : result.error);
  } catch (caught) {
    console.error('WhatsApp support reply failed', caught);
  }
}

/**
 * Replies held while the window was shut, sent now that the parent has
 * written again (which reopened it).
 */
export async function deliverHeldReplies(admin: Admin, ticketId: string): Promise<void> {
  const { data: held } = await admin
    .from('platform_support_messages')
    .select('id')
    .eq('ticket_id', ticketId)
    .eq('whatsapp_status', 'skipped')
    .eq('is_internal', false)
    .eq('from_school', false)
    .order('created_at')
    .limit(10);
  for (const message of held ?? []) await sendSupportReply(admin, message.id);
}

/* -------------------------------------------------------------------------- */
/* Rating a closed chat (0702)                                                 */
/* -------------------------------------------------------------------------- */

export const RATING_TEXT = {
  ask: (reference: string | null) =>
    `✅ Your ${ROUTING_PRODUCT} support request${reference ? ` ${reference}` : ''} is closed.\n\nHow did we do? Reply with a number from *1* (poor) to *5* (excellent).`,
  thanks: (rating: number) =>
    `${'⭐'.repeat(rating)} Thank you! Anything you would like to add? Type it here, or reply MENU for your school's options.`,
  noted: 'Thank you — we have passed that on to the team. 🙏',
};

/**
 * A chat has just been resolved or closed: ask how it went, once. A web or app
 * chat asks in its own panel, so this only stamps `rating_asked_at`; a WhatsApp
 * chat is asked on WhatsApp, inside the 24-hour window. Never throws.
 */
export async function askForRating(admin: Admin, ticketId: string): Promise<void> {
  try {
    const { data: ticket } = await admin
      .from('platform_support_tickets')
      .select('id, reference, source, whatsapp_number, rating_asked_at, rated_at')
      .eq('id', ticketId)
      .maybeSingle();
    if (!ticket || ticket.rating_asked_at || ticket.rated_at) return;
    await admin.from('platform_support_tickets').update({ rating_asked_at: new Date().toISOString() }).eq('id', ticketId);

    const to = ticket.source === 'whatsapp' ? ticket.whatsapp_number : null;
    if (!to) return;
    const since = new Date(Date.now() - WINDOW_MS).toISOString();
    const { data: recent } = await admin
      .from('whatsapp_inbound')
      .select('id')
      .eq('from_number', to)
      .gte('received_at', since)
      .limit(1);
    if (!recent || recent.length === 0) return;
    const account = await sharedWhatsappAccount(admin);
    if (!account) return;
    await sendViaProvider({
      provider: account.provider,
      phoneNumberId: account.sharedNumber,
      accessToken: account.key,
      to,
      body: RATING_TEXT.ask(ticket.reference),
      idempotencyKey: `support-rate-${ticket.id}`,
    });
  } catch (caught) {
    console.error('Asking for a support rating failed', caught);
  }
}

/**
 * A WhatsApp reply to a closed chat: a digit 1–5 is the rating, and the next
 * sentence within a quarter of an hour is the feedback. Returns the answer to
 * send, or null when the message was neither (so the chat carries on as usual).
 */
export async function takeRating(
  admin: Admin,
  ticketId: string,
  body: string | null | undefined,
  now: Date,
): Promise<string | null> {
  const text = (body ?? '').trim();
  if (!text) return null;
  const { data: ticket } = await admin
    .from('platform_support_tickets')
    .select('id, status, rating, feedback, rated_at, rating_asked_at')
    .eq('id', ticketId)
    .maybeSingle();
  if (!ticket || (ticket.status !== 'resolved' && ticket.status !== 'closed') || !ticket.rating_asked_at) return null;

  if (!ticket.rated_at && /^[1-5]$/.test(text)) {
    const rating = Number(text);
    await admin
      .from('platform_support_tickets')
      .update({ rating, rated_at: now.toISOString() })
      .eq('id', ticket.id)
      .is('rated_at', null);
    await admin.from('platform_support_messages').insert({
      ticket_id: ticket.id,
      body: `Rated ${'★'.repeat(rating)}${'☆'.repeat(5 - rating)} (${rating}/5) on WhatsApp`,
      is_internal: true,
      from_school: false,
      author_name: 'SchoolDemo WhatsApp',
      crm_notified_at: now.toISOString(),
    });
    return RATING_TEXT.thanks(rating);
  }

  const fresh = ticket.rated_at && now.getTime() - new Date(ticket.rated_at).getTime() < 15 * 60_000;
  if (fresh && !ticket.feedback && text.toLowerCase() !== 'menu') {
    await admin.from('platform_support_tickets').update({ feedback: text.slice(0, 2000) }).eq('id', ticket.id);
    await admin.from('platform_support_messages').insert({
      ticket_id: ticket.id,
      body: `Feedback on WhatsApp: “${text.slice(0, 2000)}”`,
      is_internal: true,
      from_school: false,
      author_name: 'SchoolDemo WhatsApp',
      crm_notified_at: now.toISOString(),
    });
    return RATING_TEXT.noted;
  }
  return null;
}
