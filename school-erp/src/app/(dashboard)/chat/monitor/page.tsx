import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { listMonitoredConversationSummaries } from '@/features/chat/queries';
import { listMonitoredConversations } from '@/features/chat/actions';
import { MonitorConsole } from '@/features/chat/monitor-console';

export const metadata: Metadata = { title: 'Monitored chats' };

/**
 * Everything this member of staff has been put in a position to watch.
 *
 * Monitoring used to live as a cramped list at the bottom of the conversation
 * sidebar, opening each thread in a dialog on top of the reader's own chat —
 * which read as if the monitored thread were one of their conversations. It is
 * not: they are not a participant, and the read is filed to the activity log.
 *
 * What the list can hold has since grown well past the class groups that page
 * was built for. Since 0383 it also carries the ONE-TO-ONE chats inside each
 * assigned scope — which is what a school means when it asks for chat
 * supervision — and, for an administrator, every conversation in the tenant.
 * That is why the search box is not decoration: an administrator's list is the
 * school.
 */
export default async function MonitoredChatsPage() {
  await requirePage('communication_chat');
  const supabase = await createClient();
  const initial = await listMonitoredConversationSummaries(supabase);

  return (
    <>
      <PageHeader
        title="Monitored chats"
        description="See the chats you have access to. This includes group chats, direct chats within those groups and other chats assigned to you."
        breadcrumbs={[{ label: 'Chat Room', href: '/chat' }, { label: 'Monitored chats' }]}
        badge={
          initial.total > 0 ? (
            <span className="rounded-full border border-cyan-300 bg-cyan-50 px-2 py-0.5 text-[10px] font-bold text-cyan-700 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300">
              {initial.total}
            </span>
          ) : undefined
        }
      />
      <MonitorConsole initial={initial} search={listMonitoredConversations} />
    </>
  );
}
