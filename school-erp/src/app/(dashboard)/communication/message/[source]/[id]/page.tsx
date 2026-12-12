import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { requirePage } from '@/lib/auth/session';
import { canEdit } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { MessageReader, type ReaderMessage } from '@/features/communication/message-reader';
import { identifyRecipients } from '@/features/communication/recipients';
import { loadNoticeEngagement, NO_ENGAGEMENT } from '@/features/communication/notice-engagement';

/**
 * The log's word for a hat, and the identifier's word for a person.
 *
 * `message_log.recipient_kind` is the SENDER's vocabulary — it says `guardian`
 * because that is the table the address came out of. `RecipientIdentity.kind`
 * is the READER's — it says `parent`, because that is what a school calls them
 * on a screen. `applicant` and `other` map to nothing on purpose: neither has a
 * record in the three tables the identifier indexes, so naming a kind for them
 * would only suppress the guess that might still recognise the address.
 */
const IDENTITY_KIND: Record<string, 'student' | 'parent' | 'staff'> = {
  staff: 'staff',
  guardian: 'parent',
  student: 'student',
};

import { describePurpose } from '@/features/communication/purpose';

/**
 * One message, on a page of its own.
 *
 * ── Why a page and not the dialog it replaces ─────────────────────────────
 * A message is a thing a school comes back to. It is quoted in a phone call
 * with a parent, forwarded to a colleague as a link, opened from a search
 * result, and read three months later when somebody asks what exactly was
 * said. A dialog can do none of that: it has no address, so it cannot be sent
 * to anybody or bookmarked; it is trapped inside whichever list happened to
 * open it; and it is sized for a glance rather than for reading four
 * paragraphs and a table of two hundred recipients.
 *
 * Every mail client in the world settles this the same way, and for the same
 * reasons. So the list navigates here.
 *
 * ── Why one route for three tables ────────────────────────────────────────
 * `source` says which one to read. A campaign, a transport log row and a
 * notification are stored apart because they ARE different — one has an
 * audience, one has an address, one has an owner — but the act of reading them
 * is identical, and three routes would be three layouts drifting apart.
 */

interface Props {
  params: Promise<{ source: string; id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { source } = await params;
  return {
    title:
      source === 'notification'
        ? 'Notification'
        : source === 'log'
          ? 'Message'
          : 'Campaign',
  };
}

export default async function MessageReaderPage({ params }: Props) {
  const session = await requirePage('communication');
  const { source, id } = await params;
  const supabase = await createClient();

  if (source !== 'campaign' && source !== 'log' && source !== 'notification') notFound();

  const mayEdit = canEdit({ role: session.role, permissions: session.permissions }, 'communication');

  /* ── A campaign ───────────────────────────────────────────────────────── */
  if (source === 'campaign') {
    const { data } = await supabase.from('communications').select('*').eq('id', id).maybeSingle();
    if (!data) notFound();

    /**
     * The author, read separately.
     *
     * `created_by` points at `profiles`, and joining it in the select is
     * refused by RLS for a non-admin — the campaign would silently lose its
     * author for exactly the people most likely to be reading it.
     */
    const { data: author } = data.created_by
      ? await supabase.from('profiles').select('full_name').eq('id', data.created_by).maybeSingle()
      : { data: null };

    /* A notice that is up: likes and views under it, as on the family board.
       Opening it here is a staff member reading it, so it counts as their view
       — the same first-stamp-wins receipt the portals write. */
    const carries = data.channels?.length ? data.channels : [data.channel];
    const isPublishedNotice =
      data.status === 'sent' && carries.length > 0 && carries.every((c) => c === 'notice');
    let engagement: ReaderMessage['engagement'] = null;
    if (isPublishedNotice) {
      await supabase.from('communication_reads').upsert(
        { communication_id: data.id, profile_id: session.userId, school_id: session.schoolId },
        { onConflict: 'communication_id,profile_id', ignoreDuplicates: true },
      );
      engagement = (await loadNoticeEngagement([data.id])).get(data.id) ?? NO_ENGAGEMENT;
    }

    const message: ReaderMessage = {
      source: 'campaign',
      id: data.id,
      subject: data.title,
      body: data.body,
      channels: data.channels?.length ? data.channels : [data.channel],
      status: data.status,
      sender: author?.full_name ?? 'A colleague',
      at: data.sent_at ?? data.created_at,
      scheduledFor: data.scheduled_for,
      tag: data.tag,
      audience: data.audience,
      className: data.class_name,
      section: data.section,
      delivered: data.delivered_count,
      failed: data.failed_count,
      attachments: data.attachments ?? [],
      dltTemplateId: data.dlt_template_id,
      error: data.error,
      recipient: null,
      provider: null,
      providerRef: null,
      purpose: null,
      unread: false,
      href: null,
      readAt: null,
      identity: null,
      canManage: mayEdit,
      engagement,
    };

    return <MessageReader message={message} />;
  }

  /* ── One transport attempt ────────────────────────────────────────────── */
  if (source === 'log') {
    const { data } = await supabase.from('message_log').select('*').eq('id', id).maybeSingle();
    if (!data) notFound();

    /**
     * The number in the log, turned back into a person.
     *
     * `message_log` stores what was dialled and nothing else — the right thing
     * for a transport record and useless to read. Resolved here rather than
     * stored, so an address later reassigned simply stops matching instead of
     * leaving a stale name attached to somebody else's phone.
     */
    const identities = await identifyRecipients(
      [data.recipient],
      supabase,
      // Which hat this was addressed to, where the row says (0517) — otherwise
      // a shared address is resolved to whoever the identifier happens to read
      // first, which is the child.
      data.recipient_kind && IDENTITY_KIND[data.recipient_kind]
        ? new Map([[data.recipient, IDENTITY_KIND[data.recipient_kind]]])
        : undefined,
    );
    const identity = identities.get(data.recipient) ?? null;

    const message: ReaderMessage = {
      source: 'log',
      id: data.id,
      subject: describePurpose(data.purpose),
      body: data.preview,
      channels: [data.channel],
      status: data.status,
      sender: data.provider ?? 'Sent automatically',
      at: data.created_at,
      scheduledFor: null,
      tag: null,
      audience: null,
      className: null,
      section: null,
      delivered: null,
      failed: null,
      attachments: [],
      dltTemplateId: null,
      error: data.error,
      recipient: data.recipient,
      provider: data.provider,
      providerRef: data.provider_ref,
      purpose: data.purpose,
      unread: false,
      href: null,
      readAt: null,
      identity,
      canManage: false,
    };

    return <MessageReader message={message} />;
  }

  /* ── Something in this person's own inbox ─────────────────────────────── */
  const { data } = await supabase.from('notifications').select('*').eq('id', id).maybeSingle();
  if (!data) notFound();

  /**
   * Opening it IS reading it.
   *
   * Every mail client marks a message read when you open it, and an inbox that
   * needs a separate press to agree that you have read what is on the screen
   * in front of you keeps a badge that stops meaning anything. The write is
   * scoped by RLS to this person's own row and is allowed to fail quietly —
   * being unable to tick it off is not a reason to refuse to show it.
   */
  const readAt = data.read_at ?? new Date().toISOString();

  if (!data.read_at) {
    await supabase
      .from('notifications')
      .update({ read_at: readAt })
      .eq('id', data.id);
  }

  const message: ReaderMessage = {
    source: 'notification',
    id: data.id,
    subject: data.title,
    body: data.body,
    channels: ['push'],
    status: 'read',
    sender: data.category ? data.category.replace(/_/g, ' ') : 'The system',
    at: data.created_at,
    scheduledFor: null,
    tag: data.category,
    audience: null,
    className: null,
    section: null,
    delivered: null,
    failed: null,
    attachments: [],
    dltTemplateId: null,
    error: null,
    recipient: 'You',
    provider: null,
    providerRef: null,
    purpose: data.category,
    unread: !data.read_at,
    href: data.link,
    // The receipt, with its time. On the first open that time is this moment —
    // which is the truth, and is why it is computed once above rather than
    // read back from a row that was written a millisecond ago.
    readAt,
    identity: null,
    canManage: false,
  };

  return <MessageReader message={message} />;
}
