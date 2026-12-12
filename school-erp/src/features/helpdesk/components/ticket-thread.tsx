'use client';

import { useRouter } from 'next/navigation';

import { MessageCircle, StickyNote } from '@/components/icons';
import { addTicketNote, recordTicketFile, replyToTicket } from '@/features/helpdesk/actions';
import { ChatThread, type ChatItem } from '@/features/helpdesk/components/chat-thread';
import {
  ThreadComposer,
  type ComposerPerson,
} from '@/features/helpdesk/components/thread-composer';
import type { TicketFile, TicketPost } from '@/features/helpdesk/queries';
import { handleActionResult } from '@/lib/forms';

/** Posts and files, merged into one run of bubbles for [ChatThread]. */
function chatItems(posts: TicketPost[], files: TicketFile[], viewerId: string): ChatItem[] {
  return [
    ...posts.map((post) => ({
      id: `m-${post.id}`,
      kind: 'message' as const,
      mine: post.authorId === viewerId,
      who: post.authorName ?? 'Somebody at the school',
      at: post.createdAt,
      body: post.body,
    })),
    ...files.map((file) => ({
      id: `f-${file.id}`,
      kind: 'file' as const,
      mine: file.uploadedById === viewerId,
      who: file.uploadedByName,
      at: file.createdAt,
      file: { label: file.label, url: file.url, sizeBytes: file.sizeBytes, mimeType: file.mimeType },
    })),
  ];
}

/**
 * The two conversations on a ticket, and the line between them.
 *
 * They are two components rather than one with a toggle, and two TABLES
 * underneath (0547), for the same reason: a boolean on one list is one forgotten
 * filter away from showing a family what a teacher wrote about them. Here the
 * separation is visible as well as structural — the notes panel is amber, says
 * who can read it, and says it above the box rather than under the Send button.
 */

export function TicketConversation({
  ticketId,
  messages,
  canReply,
  /** Shown to the requester when their reply is what will reopen the ticket. */
  replyReopens = false,
  /** The profile reading the page, so their own messages can be sided. */
  viewerId,
  schoolId,
  opening,
  files = [],
}: {
  ticketId: string;
  messages: TicketPost[];
  canReply: boolean;
  replyReopens?: boolean;
  viewerId: string;
  /** The tenant, for the storage path an attachment is written to. */
  schoolId: string;
  /** The request as it was raised — the conversation's first bubble. */
  opening?: { subject: string; body: string | null; who: string | null; mine: boolean; at: string };
  /** The ticket's own files (never an internal note's), drawn where they were sent. */
  files?: TicketFile[];
}) {
  const router = useRouter();

  const items: ChatItem[] = [
    ...(opening
      ? [
          {
            id: 'opening',
            kind: 'opening' as const,
            mine: opening.mine,
            who: opening.who,
            at: opening.at,
            subject: opening.subject,
            body: opening.body ?? undefined,
          },
        ]
      : []),
    ...chatItems(messages, files, viewerId),
  ];

  return (
    <section className="surface-card overflow-hidden">
      <header className="flex items-center gap-3 border-b border-border bg-gradient-to-br from-sky-50/90 to-transparent px-4 py-3 dark:from-sky-500/10">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200"
          aria-hidden
        >
          <MessageCircle className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight">Conversation</h2>
          <p className="text-xs text-muted-foreground">
            Everything here is visible to whoever raised the ticket.
          </p>
        </div>
      </header>

      <ChatThread
        className="h-[min(680px,72vh)]"
        items={items}
        empty="Nobody has answered yet."
        composer={
          canReply ? (
            <ThreadComposer
              schoolId={schoolId}
              ticketId={ticketId}
              placeholder="Write a reply…"
              submitLabel="Reply"
              notice={
                replyReopens
                  ? 'This ticket has been marked finished. Replying reopens it and tells the desk.'
                  : undefined
              }
              onSend={async ({ body }) => {
                const result = await replyToTicket({ ticket_id: ticketId, body });
                handleActionResult(result, { successMessage: 'Reply sent.' });
                if (result.ok) router.refresh();
                return result.ok;
              }}
              onRecordFile={async (input) => {
                const recorded = await recordTicketFile(input);
                return { ok: recorded.ok, error: recorded.ok ? undefined : recorded.error };
              }}
            />
          ) : undefined
        }
      />
    </section>
  );
}

export function TicketInternalNotes({
  ticketId,
  notes,
  canAdd,
  schoolId,
  colleagues,
  viewerId,
  files = [],
}: {
  ticketId: string;
  notes: TicketPost[];
  canAdd: boolean;
  schoolId: string;
  viewerId: string;
  /** Files filed as internal — they belong with the notes, never the conversation. */
  files?: TicketFile[];
  /** Colleagues who can be tagged on a note. Notification only — see the composer. */
  colleagues: ComposerPerson[];
}) {
  const router = useRouter();

  if (!canAdd && notes.length === 0) return null;

  return (
    <section className="surface-card overflow-hidden">
      <header className="flex items-center gap-3 border-b border-border bg-gradient-to-br from-amber-50/90 to-transparent px-4 py-3 dark:from-amber-500/10">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200"
          aria-hidden
        >
          <StickyNote className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight">Internal notes</h2>
          <p className="text-xs text-muted-foreground">
            The desk only. Never shown to whoever raised the ticket.
          </p>
        </div>
      </header>

      <ChatThread
        className="max-h-[520px]"
        tone="amber"
        items={chatItems(notes, files, viewerId)}
        empty="No notes yet."
        composer={
          canAdd ? (
            <ThreadComposer
              schoolId={schoolId}
              ticketId={ticketId}
              placeholder="A note only the desk will read…"
              submitLabel="Add note"
              tone="amber"
              // Files attached here are filed as INTERNAL, so they inherit the
              // note's invisibility — 0548 puts them in a different folder and
              // the storage policy reads it.
              internal
              people={colleagues}
              onSend={async ({ body, notifyStaffIds }) => {
                const result = await addTicketNote({
                  ticket_id: ticketId,
                  body,
                  notify_staff_ids: notifyStaffIds,
                });
                handleActionResult(result, {
                  successMessage:
                    notifyStaffIds.length > 0
                      ? `Note added, and ${notifyStaffIds.length} colleague${notifyStaffIds.length === 1 ? '' : 's'} told.`
                      : 'Note added.',
                });
                if (result.ok) router.refresh();
                return result.ok;
              }}
              onRecordFile={async (input) => {
                const recorded = await recordTicketFile({ ...input, internal: true });
                return { ok: recorded.ok, error: recorded.ok ? undefined : recorded.error };
              }}
            />
          ) : undefined
        }
      />
    </section>
  );
}
