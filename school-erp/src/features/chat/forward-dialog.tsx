'use client';

import { Loader2 } from '@/components/icon-set';
import { useState } from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { ActionResult } from '@/lib/actions/types';
import type { ChatMessage, ConversationSummary } from '@/features/chat/queries';

function displayName(conversation: Pick<ConversationSummary, 'kind' | 'other' | 'group'>): string {
  return conversation.kind === 'dm' ? (conversation.other?.fullName ?? 'Unknown') : (conversation.group?.name ?? 'Group');
}

/** Picks an existing conversation to forward a message into — reuses `ChatWorkspace`'s own conversation list. */
export function ForwardDialog({
  open,
  onOpenChange,
  message,
  conversations,
  forwardMessage,
  onForwarded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  message: ChatMessage | null;
  conversations: ConversationSummary[];
  forwardMessage: (input: unknown) => Promise<ActionResult<ChatMessage>>;
  onForwarded: (targetConversationId: string) => void;
}) {
  const [sendingTo, setSendingTo] = useState<string | null>(null);

  async function handleForward(targetConversationId: string) {
    if (!message || sendingTo) return;
    setSendingTo(targetConversationId);
    const result = await forwardMessage({ messageId: message.id, targetConversationId });
    setSendingTo(null);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    onOpenChange(false);
    onForwarded(targetConversationId);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Forward message</DialogTitle>
          <DialogDescription>Choose a conversation to forward this to.</DialogDescription>
        </DialogHeader>

        {conversations.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">No conversations yet.</p>
        ) : (
          <ul className="max-h-80 space-y-1 overflow-y-auto">
            {conversations.map((conversation) => {
              const name = displayName(conversation);
              const busy = sendingTo === conversation.id;
              return (
                <li key={conversation.id}>
                  <button
                    type="button"
                    onClick={() => handleForward(conversation.id)}
                    disabled={sendingTo !== null}
                    className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm hover:bg-accent disabled:opacity-60"
                  >
                    <Avatar size="sm">
                      <AvatarFallback>{name.slice(0, 1).toUpperCase()}</AvatarFallback>
                    </Avatar>
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {busy && <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
