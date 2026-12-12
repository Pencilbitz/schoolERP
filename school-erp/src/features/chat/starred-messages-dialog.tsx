'use client';

import { Loader2, Star } from '@/components/icon-set';
import { useEffect, useState } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/shared/states';
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { formatRelative } from '@/lib/format';
import { stripMentionTokens } from '@/features/chat/mentions';
import type { StarredMessage } from '@/features/chat/queries';

/** Every message the caller has starred, across all conversations — reachable from the workspace header. */
export function StarredMessagesDialog({
  open,
  onOpenChange,
  listStarredMessages,
  unstarMessage,
  onOpenMessage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listStarredMessages: () => Promise<ActionResult<StarredMessage[]>>;
  unstarMessage: (messageId: string) => Promise<ActionResult<null>>;
  /**
   * Open the conversation AT this message.
   *
   * It used to be `onSelectConversation(conversationId)`, which opened the
   * thread on its newest page — so a star on "the fee is due on the 16th"
   * took the reader to today's messages and left them to scroll back for the
   * thing they had bookmarked. The message id is the whole point of the row,
   * so it is passed too and the workspace anchors the thread on it.
   */
  onOpenMessage: (conversationId: string, messageId: string) => void;
}) {
  const [loading, startLoad] = useTransition();
  const [messages, setMessages] = useState<StarredMessage[]>([]);

  // The pending flag comes from `useTransition` rather than a manual boolean
  // so the fetch itself can stay a plain `setState` inside it — same shape as
  // `ChatWorkspace`'s own thread loader.
  useEffect(() => {
    if (!open) return;
    startLoad(async () => {
      const result = await listStarredMessages();
      setMessages(result.ok ? result.data : []);
    });
  }, [open, listStarredMessages]);

  async function handleUnstar(messageId: string) {
    setMessages((previous) => previous.filter((m) => m.id !== messageId));
    const result = await unstarMessage(messageId);
    if (!result.ok) notifyActionFailure(result);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Starred messages</DialogTitle>
          <DialogDescription>Messages you have starred, across every conversation.</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ) : messages.length === 0 ? (
          <EmptyState icon={Star} title="No starred messages" className="border-0 bg-transparent" />
        ) : (
          <ul className="max-h-96 space-y-1 overflow-y-auto">
            {messages.map((message) => (
              <li key={message.id} className="rounded-md border border-border p-2.5 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    onOpenMessage(message.conversationId, message.id);
                    onOpenChange(false);
                  }}
                  className="block w-full text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{message.conversationName}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {formatRelative(message.created_at)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-muted-foreground">
                    {stripMentionTokens(message.body) || (message.attachments.length > 0 ? '📎 Attachment' : '')}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => handleUnstar(message.id)}
                  className="mt-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  Unstar
                </button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
