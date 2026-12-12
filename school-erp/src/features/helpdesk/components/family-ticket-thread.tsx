'use client';

import { useRouter } from 'next/navigation';

import { MessageCircle } from '@/components/icons';
import { PortalPanel } from '@/features/parents/portal-panel';
import type { PortalTicketFile, PortalTicketPost } from '@/features/helpdesk/portal-queries';
import {
  recordFamilyTicketFile,
  replyToFamilyTicket,
} from '@/features/helpdesk/portal-actions';
import { ThreadComposer } from '@/features/helpdesk/components/thread-composer';
import { handleActionResult } from '@/lib/forms';
import { ChatThread, type ChatItem } from '@/features/helpdesk/components/chat-thread';

/**
 * The family's view of a ticket's conversation.
 *
 * ── Sided bubbles, and why ─────────────────────────────────────────────────
 * The staff thread does not side its messages — a clerk is reading a record. A
 * family is reading a CONVERSATION, and the one thing they need to know at a
 * glance is which lines are the school's. So their own sit right and tinted, the
 * school's sit left and plain, which is the shape every messaging app on their
 * phone already taught them.
 *
 * ── The reply box is here even on a finished request ────────────────────────
 * Replying is what reopens a ticket the school called done — the database does it,
 * inside `ticket_messages_after_insert()`, because a parent holds no grant that
 * would let them change a status. Hiding the box on a resolved request would mean
 * a family whose problem came back had no way to say so except ringing the office.
 * The note above the box says what will happen.
 */
export function FamilyTicketThread({
  ticketId,
  messages,
  files = [],
  opening,
  settled,
  canReply,
  schoolId,
  hint,
}: {
  ticketId: string;
  messages: PortalTicketPost[];
  files?: PortalTicketFile[];
  /** What the family wrote when they sent it — the first bubble, on their side. */
  opening: { subject: string; body: string | null; at: string };
  settled: boolean;
  canReply: boolean;
  schoolId: string;
  hint?: string;
}) {
  const router = useRouter();

  const items: ChatItem[] = [
    {
      id: 'opening',
      kind: 'opening',
      mine: true,
      who: 'You',
      at: opening.at,
      subject: opening.subject,
      body: opening.body ?? undefined,
    },
    ...messages.map((message) => ({
      id: `m-${message.id}`,
      kind: 'message' as const,
      mine: message.fromUs,
      who: message.fromUs ? 'You' : (message.authorName ?? 'The school'),
      at: message.createdAt,
      body: message.body,
    })),
    ...files.map((file) => ({
      id: `f-${file.id}`,
      kind: 'file' as const,
      mine: file.fromUs,
      who: file.fromUs ? 'You' : 'The school',
      at: file.createdAt,
      file: { label: file.label, url: file.url, sizeBytes: file.sizeBytes, mimeType: file.mimeType },
    })),
  ];

  return (
    <PortalPanel
      tone="sky"
      icon={MessageCircle}
      title="Conversation"
      hint={hint ?? 'Everything you and the school have said about this.'}
      bodyClassName="p-0"
    >
      <div className="overflow-hidden">
        <ChatThread
          className="h-[min(640px,70vh)]"
          items={items}
          empty="The school has your request and will answer here."
          composer={
            canReply ? (
              <ThreadComposer
                schoolId={schoolId}
                ticketId={ticketId}
                placeholder="Write a message…"
                submitLabel="Send"
                notice={
                  settled
                    ? 'The school has marked this finished. If it is not, sending a message opens it again and tells them.'
                    : undefined
                }
                onSend={async ({ body }) => {
                  const result = await replyToFamilyTicket({ ticket_id: ticketId, body });
                  handleActionResult(result, {
                    successMessage: settled
                      ? 'Sent — the school has been told your request is not finished.'
                      : 'Sent.',
                  });
                  if (result.ok) router.refresh();
                  return result.ok;
                }}
                onRecordFile={async (input) => {
                  const recorded = await recordFamilyTicketFile(input);
                  return { ok: recorded.ok, error: recorded.ok ? undefined : recorded.error };
                }}
              />
            ) : undefined
          }
        />
      </div>
    </PortalPanel>
  );
}
