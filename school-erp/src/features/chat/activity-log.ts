import 'server-only';

import { createClient } from '@/lib/supabase/server';
import type { Json } from '@/types/database';

/**
 * Chat's own activity trail (0155) — deliberately separate from
 * `recordAudit`/`recordActivity` (src/lib/audit.ts): those are for
 * administrative mutations gated by `requirePage(page,'edit')`, the wrong
 * shape for a parent sending a message. `log_chat_activity` only needs an
 * authenticated session, same contract as `recordActivity`: fire-and-forget,
 * never throws — a logging hiccup must never fail the chat action it's
 * attached to.
 */

export type ChatEventType =
  | 'message.sent'
  | 'message.edited'
  | 'message.deleted'
  | 'message.starred'
  | 'message.unstarred'
  | 'message.pinned'
  | 'message.unpinned'
  | 'message.reacted'
  | 'message.reaction_removed'
  | 'message.forwarded'
  /** A moderator cleared someone else's message from the thread (0379). */
  | 'message.taken_down'
  | 'group.created'
  | 'group.member_added'
  | 'group.member_removed'
  | 'group.admin_changed'
  | 'group.settings_changed'
  | 'chat.settings_changed'
  | 'monitor.viewed_conversation'
  /** A monitor wrote into a conversation they watch but are not in (0383). */
  | 'monitor.intervened'
  | 'block.created'
  | 'block.removed'
  | 'report.created'
  | 'report.resolved'
  | 'report.dismissed'
  | 'keyword_filter.created'
  | 'keyword_filter.updated'
  | 'keyword_filter.deleted'
  | 'broadcast.created';

export interface ChatActivityEntry {
  conversationId?: string | null;
  eventType: ChatEventType;
  entityId?: string | null;
  entityLabel?: string | null;
  meta?: Record<string, unknown>;
}

export async function logChatActivity(entry: ChatActivityEntry): Promise<void> {
  try {
    const supabase = await createClient();

    const { error } = await supabase.rpc('log_chat_activity', {
      p_conversation_id: entry.conversationId ?? null,
      p_event_type: entry.eventType,
      p_entity_id: entry.entityId ?? null,
      p_entity_label: entry.entityLabel ?? null,
      p_meta: (entry.meta ?? {}) as Json,
    });

    if (error) console.error('[chat-activity] log_chat_activity failed:', error.message);
  } catch (error) {
    console.error('[chat-activity] log_chat_activity threw:', error);
  }
}
