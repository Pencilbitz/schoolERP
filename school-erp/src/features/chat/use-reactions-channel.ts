'use client';

import { useEffect, useRef } from 'react';

import { subscribeWhenAuthenticated } from '@/features/chat/realtime';
import type { MessageReactionRow } from '@/types/database';

/**
 * Live INSERT/UPDATE/DELETE on `message_reactions` for one conversation —
 * same shape as `useMessagesChannel`, made possible by `conversation_id`
 * being denormalized onto the row (0126) purely so this filter can exist;
 * `message_reactions` has no other column a `postgres_changes` subscription
 * could filter a single open thread by.
 */
export function useReactionsChannel(
  conversationId: string,
  handlers: {
    onUpsert?: (row: MessageReactionRow) => void;
    onDelete?: (row: Pick<MessageReactionRow, 'message_id' | 'profile_id'>) => void;
  },
) {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    return subscribeWhenAuthenticated((supabase) =>
      supabase
      .channel(`reactions:${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'message_reactions',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => handlersRef.current.onUpsert?.(payload.new as MessageReactionRow),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'message_reactions',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => handlersRef.current.onUpsert?.(payload.new as MessageReactionRow),
      )
      .on(
        'postgres_changes',
        {
          event: 'DELETE',
          schema: 'public',
          table: 'message_reactions',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => handlersRef.current.onDelete?.(payload.old as Pick<MessageReactionRow, 'message_id' | 'profile_id'>),
      )
      .subscribe((status, error) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[chat] live reactions for ${conversationId}: ${status}`, error);
        }
      }),
    );
  }, [conversationId]);
}
