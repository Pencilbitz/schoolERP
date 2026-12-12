import type { Metadata } from 'next';

import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getChatSettings } from '@/features/chat/settings';
import { ChatWorkspace } from '@/features/chat/chat-workspace';
import { getBlockedProfileIds, listChatClassFilters, listConversations } from '@/features/chat/queries';
import { listDepartmentScopeOptions, listSectionScopeOptions } from '@/features/chat/moderation-queries';
import {
  addGroupMember,
  blockProfile,
  createBroadcast,
  createClassChatGroups,
  createGroupConversation,
  createTransportChatGroups,
  deleteMessageForEveryone,
  editMessage,
  forwardMessage,
  getGroupMembers,
  getMessageAttachments,
  getMessageReactions,
  getMessageReplyPreview,
  listConversationAttachments,
  listMentionedMessages,
  listMonitoredConversations,
  listMyConversations,
  listPinnedMessages,
  listStarredMessages,
  loadConversationMessages,
  cancelScheduledMessage,
  deleteChatTemplate,
  dismissScheduledMessage,
  getMessageReceipts,
  listChatTemplates,
  listClassGroups,
  listMyScheduledMessages,
  listTransportGroups,
  loadMessagesAround,
  loadNewerMessages,
  noteTemplateUsed,
  saveChatTemplate,
  scheduleMessage,
  searchChatMessages,
  loadOlderMessages,
  markConversationDelivered,
  markConversationRead,
  pinMessage,
  reactToMessage,
  removeGroupMember,
  removeReaction,
  reportMessage,
  resolveBroadcastRecipients,
  searchContacts,
  unblockProfile,
  sendMessage,
  setConversationState,
  setGroupAdmin,
  starMessage,
  startConversation,
  unpinMessage,
  unstarMessage,
  updateGroupConversation,
} from '@/features/chat/actions';

export const metadata: Metadata = { title: 'Chat Room' };

export default async function ChatPage() {
  const session = await requirePage('communication_chat');
  const supabase = await createClient();
  const [
    conversations,
    broadcastSections,
    broadcastDepartments,
    blockedProfileIds,
    monitoredResult,
    chatSettings,
    classFilters,
  ] = await Promise.all([
    listConversations(supabase, session.userId),
    listSectionScopeOptions(),
    listDepartmentScopeOptions(),
    getBlockedProfileIds(supabase, session.userId),
    listMonitoredConversations(),
    getChatSettings(supabase, session.schoolId),
    listChatClassFilters(supabase, session.schoolId),
  ]);
  const monitoredConversations = monitoredResult.ok ? monitoredResult.data.rows : [];

  /**
   * Whether this person may stand up a group at all — Settings → Chat
   * settings, enforced in `createGroupConversation` since the two flags 0296
   * added were read by nothing.
   *
   * Read here as well as there so the control is absent rather than present
   * and refused: a "New group" button that always ends in a toast explaining a
   * setting is worse than no button, and an administrator is outside these
   * rules everywhere else in chat.
   */
  const canCreateGroups =
    session.role === 'admin' ||
    session.role === 'super_admin' ||
    chatSettings.flags.staff_group_creation ||
    chatSettings.flags.teacher_parent_group_creation;

  /**
   * Class groups (0631): administrators always; staff when Chat settings says
   * so, and then only for the classes they teach — which the dialog's RPC
   * works out, so a teacher with no class simply sees an empty list.
   */
  const isAdmin = session.role === 'admin' || session.role === 'super_admin';
  const canCreateClassGroups = isAdmin || chatSettings.flags.staff_class_group_creation;

  /**
   * Transport groups (0632): administrators always; staff when Chat settings
   * says so AND they can edit Transport — the people who run the routes. The
   * RPC asks both again (`can_access('transport', true)`).
   */
  const canCreateTransportGroups =
    isAdmin ||
    (chatSettings.flags.staff_transport_group_creation &&
      canEdit({ role: session.role, permissions: session.permissions }, 'transport'));

  // No PageHeader: chat is a messenger, not a report, and the title block cost
  // it a fifth of the viewport. The conversation list names itself and the
  // thread header names who you are talking to, so the page's own chrome was
  // saying nothing the screen did not already say. The shell's back link is
  // untouched — it is rendered by the layout, not here.
  return (
    <>
      <ChatWorkspace
        currentProfileId={session.userId}
        schoolId={session.schoolId}
        initialConversations={conversations}
        initialBlockedProfileIds={blockedProfileIds}
        canCreateGroups={canCreateGroups}
        canCreateClassGroups={canCreateClassGroups}
        canCreateTransportGroups={canCreateTransportGroups}
        classFilters={classFilters}
        broadcastSections={broadcastSections}
        broadcastDepartments={broadcastDepartments}
        monitoredConversations={monitoredConversations}
        canMonitor
        actions={{
          startConversation,
          createGroupConversation,
          sendMessage,
          loadConversationMessages,
          cancelScheduledMessage,
          deleteChatTemplate,
          dismissScheduledMessage,
          getMessageReceipts,
          listChatTemplates,
          listMyScheduledMessages,
          loadMessagesAround,
          loadNewerMessages,
          noteTemplateUsed,
          saveChatTemplate,
          scheduleMessage,
          searchChatMessages,
          loadOlderMessages,
          markConversationRead,
          markConversationDelivered,
          searchContacts,
          listMyConversations,
          setConversationState,
          getMessageAttachments,
          listConversationAttachments,
          getGroupMembers,
          addGroupMember,
          removeGroupMember,
          setGroupAdmin,
          updateGroupConversation,
          getMessageReplyPreview,
          editMessage,
          deleteMessageForEveryone,
          starMessage,
          unstarMessage,
          pinMessage,
          unpinMessage,
          listPinnedMessages,
          listStarredMessages,
          listMentionedMessages,
          forwardMessage,
          reactToMessage,
          removeReaction,
          getMessageReactions,
          reportMessage,
          blockProfile,
          unblockProfile,
          createBroadcast,
          resolveBroadcastRecipients,
          listClassGroups,
          createClassChatGroups,
          listTransportGroups,
          createTransportChatGroups,
        }}
      />
    </>
  );
}
