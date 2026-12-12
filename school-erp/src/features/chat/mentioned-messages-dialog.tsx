'use client';

import { AtSign, Loader2 } from '@/components/icon-set';
import { useEffect, useState } from 'react';

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/shared/states';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { formatRelative } from '@/lib/format';
import { stripMentionTokens } from '@/features/chat/mentions';
import type { MentionedMessage } from '@/features/chat/queries';

/** Every message that mentions the caller, across all conversations — reachable from the workspace header, parallel to StarredMessagesDialog. */
export function MentionedMessagesDialog({
  open,
  onOpenChange,
  listMentionedMessages,
  onOpenMessage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listMentionedMessages: () => Promise<ActionResult<MentionedMessage[]>>;
  /**
   * Open the conversation AT this message — same contract as
   * `StarredMessagesDialog`, and broken the same way before it: passing the
   * conversation id alone opened the thread at its newest page, which for a
   * mention in a busy group is nowhere near the line that named you.
   */
  onOpenMessage: (conversationId: string, messageId: string) => void;
}) {
  const [loading, startLoad] = useTransition();
  const [messages, setMessages] = useState<MentionedMessage[]>([]);

  useEffect(() => {
    if (!open) return;
    startLoad(async () => {
      const result = await listMentionedMessages();
      setMessages(result.ok ? result.data : []);
    });
  }, [open, listMentionedMessages]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mentions</DialogTitle>
          <DialogDescription>Messages where someone @mentioned you.</DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ) : messages.length === 0 ? (
          <EmptyState icon={AtSign} title="No mentions yet" className="border-0 bg-transparent" />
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
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
