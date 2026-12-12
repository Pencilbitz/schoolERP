import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { requireStudentPage } from '@/lib/auth/student-session';
import { createClient } from '@/lib/supabase/server';
import { ChatWorkspace } from '@/features/chat/chat-workspace';
import { PARENT_CHAT_CAPABILITIES } from '@/features/chat/portal-capabilities';
import { getBlockedProfileIds, listConversations } from '@/features/chat/queries';
import {
  addGroupMember,
  blockProfile,
  createBroadcast,
  createGroupConversation,
  deleteMessageForEveryone,
  editMessage,
  forwardMessage,
  getGroupMembers,
  getMessageAttachments,
  getMessageReactions,
  getMessageReplyPreview,
  listConversationAttachments,
  listMentionedMessages,
  listMyConversations,
  listPinnedMessages,
  listStarredMessages,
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
  markConversationDelivered,
  markConversationRead,
  pinMessage,
  reactToMessage,
  removeGroupMember,
  removeReaction,
  reportMessage,
  resolveBroadcastRecipients,
  searchParentContacts,
  sendMessageFromPortal,
  setConversationState,
  setGroupAdmin,
  starMessage,
  startConversationFromPortal,
  unblockProfile,
  unpinMessage,
  unstarMessage,
  updateGroupConversation,
} from '@/features/chat/actions';

export const metadata: Metadata = { title: 'Chat' };

export default async function StudentPortalChatPage() {
  const session = await requireStudentPage('parent_chat');
  const supabase = await createClient();
  const [conversations, blockedProfileIds] = await Promise.all([
    listConversations(supabase, session.userId),
    getBlockedProfileIds(supabase, session.userId),
  ]);

  return (
    <>
      <PageHeader title="Chat" description="Message your child's teachers and the school office." />
      <ChatWorkspace
        currentProfileId={session.userId}
        schoolId={session.schoolId}
        initialConversations={conversations}
        initialBlockedProfileIds={blockedProfileIds}
        /*
          Every capability `ChatWorkspace` can withhold, spread from the one
          object that decides what a FAMILY's messenger is.

          This page passed `canCreateGroups={false}` and nothing else, and all
          the other withholding props DEFAULT TO TRUE — so a child's portal
          offered Send later and its outbox, voice notes, saved replies, Block,
          and "Delete conversation", which stamps `conversation_state.hidden_at`
          and is cleared by nothing in the product: one tap and the class
          teacher's thread is gone for good while the school believes it still
          has a line to this family. It also drew the STAFF recipient picker,
          with its Staff / Students / Parents chips over `chat_directory`, i.e.
          every active profile in the school.

          See `features/chat/portal-capabilities.ts`: the set is typed off this
          component's own props, so a new flag there fails the build here
          rather than quietly granting itself to a pupil.
        */
        {...PARENT_CHAT_CAPABILITIES}
        actions={{
          startConversation: startConversationFromPortal,
          // Staff-only server-side (create_group_conversation, 0116) — kept
          // here only to satisfy ChatWorkspaceActions' shape. canCreateGroups
          // being false means the UI never offers a path that calls it.
          createGroupConversation,
          sendMessage: sendMessageFromPortal,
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
          /* `curatedContacts` without a curated search is a blank dialog, so
             the flag above and this action move together: the escalation path
             this child's family actually has (`chat_parent_directory`, 0404),
             never `chat_directory`. Same pairing as `/parent/chat`. */
          searchContacts: searchParentContacts,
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
        }}
      />
    </>
  );
}
