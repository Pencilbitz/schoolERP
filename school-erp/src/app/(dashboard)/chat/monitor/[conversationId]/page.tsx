import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { after } from 'next/server';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { MonitoredThreadView } from '@/features/chat/monitored-thread-view';
import {
  getConversationMessages,
  getGroupMembers,
  getMonitoredConversation,
  resolveSenderNames,
} from '@/features/chat/queries';
import { loadNewerMonitoredMessages, monitorIntervene } from '@/features/chat/actions';
import { logChatActivity } from '@/features/chat/activity-log';

interface Props {
  params: Promise<{ conversationId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { conversationId } = await params;
  await requirePage('communication_chat');
  const supabase = await createClient();
  const conversation = await getMonitoredConversation(supabase, conversationId);
  return { title: conversation?.name ?? 'Monitored chat' };
}

/**
 * One monitored conversation, live.
 *
 * The caller's reach is resolved first and this conversation must be inside it.
 * RLS (0383) would refuse the messages anyway, but asking here turns "somebody
 * pasted a conversation id they cannot watch" into a 404 rather than a page
 * that renders empty and looks broken — and it is what tells the view whether
 * this person may also step in.
 */
export default async function MonitoredChatPage({ params }: Props) {
  const session = await requirePage('communication_chat');
  const { conversationId } = await params;
  const supabase = await createClient();

  const conversation = await getMonitoredConversation(supabase, conversationId);
  if (!conversation) notFound();

  const [page, members] = await Promise.all([
    getConversationMessages(supabase, conversationId, session.userId),
    getGroupMembers(supabase, conversationId),
  ]);

  // Participants are not the whole cast. A monitor's own message (0383) is
  // written by somebody who is deliberately NOT in the conversation, so a name
  // map built from the roster alone labels every intervention "Unknown" —
  // including the reader's own.
  const senderNames = await resolveSenderNames(
    supabase,
    page.messages.map((message) => message.sender_id),
    new Map(members.map((m) => [m.id, m.fullName])),
  );

  // Opening someone else's conversation is recorded, whoever did it and
  // whatever reached it. `after()` so the entry is not on the page's own
  // critical path — it is a fact about the read, not part of rendering it.
  after(() => logChatActivity({ conversationId, eventType: 'monitor.viewed_conversation' }));

  return (
    <>
      <PageHeader
        title={conversation.name}
        description={
          conversation.canIntervene
            ? "As a monitor, you can read this chat and step in if needed."
            : "Read-only — you're viewing this as an assigned monitor, not a member."
        }
        breadcrumbs={[
          { label: 'Chat Room', href: '/chat' },
          { label: 'Monitored chats', href: '/chat/monitor' },
          { label: conversation.name },
        ]}
      />
      <MonitoredThreadView
        conversation={conversation}
        initialMessages={page.messages}
        memberNames={Object.fromEntries(senderNames)}
        actions={{ loadNewerMonitoredMessages, monitorIntervene }}
      />
    </>
  );
}
