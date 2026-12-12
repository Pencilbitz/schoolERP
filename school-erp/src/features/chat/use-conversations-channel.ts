'use client';

import { useEffect, useRef } from 'react';

import { subscribeWhenAuthenticated } from '@/features/chat/realtime';
import type { MessageRow } from '@/types/database';

/**
 * Live updates for the conversation LIST — as opposed to `useMessagesChannel`,
 * which only covers the one thread currently open. Subscribes with no
 * `conversation_id` filter; Realtime still only delivers rows the caller's
 * own `messages_select`/`conversations_select` RLS policies would return, so
 * this is exactly "every message or new conversation that touches me."
 */
export function useConversationsChannel(
  profileId: string,
  handlers: {
    onMessageInsert?: (message: MessageRow) => void;
    onConversationInsert?: () => void;
  },
) {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    return subscribeWhenAuthenticated((supabase) =>
      supabase
      .channel(`chat-list:${profileId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages' },
        (payload) => handlersRef.current.onMessageInsert?.(payload.new as MessageRow),
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'conversations' },
        () => handlersRef.current.onConversationInsert?.(),
      )
      // Being added to an EXISTING group (one whose `conversations` row long
      // predates this session) never fires a `conversations` INSERT — only
      // this profile's own new membership row does.
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'conversation_participants', filter: `profile_id=eq.${profileId}` },
        () => handlersRef.current.onConversationInsert?.(),
      )
      .subscribe((status, error) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[chat] live conversation list: ${status}`, error);
        }
      }),
    );
  }, [profileId]);
}
