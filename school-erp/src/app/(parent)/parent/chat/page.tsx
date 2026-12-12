import type { Metadata } from 'next';

import { requireParentPage } from '@/lib/auth/parent-session';
import { createClient } from '@/lib/supabase/server';
import { ChatWorkspace } from '@/features/chat/chat-workspace';
import { PARENT_CHAT_CAPABILITIES } from '@/features/chat/portal-capabilities';
import {
  getBlockedProfileIds,
  listConversations,
  listParentContactLabels,
} from '@/features/chat/queries';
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
  unblockProfile,
  setConversationState,
  setGroupAdmin,
  starMessage,
  startConversationFromPortal,
  unpinMessage,
  unstarMessage,
  updateGroupConversation,
} from '@/features/chat/actions';

export const metadata: Metadata = { title: 'Chat' };

/**
 * The same workspace the student portal renders, one authorisation apart.
 *
 * `ChatWorkspace` is already scoped by `conversation_participants` — who a
 * parent may message is decided by the chat module (0111/0116), not by which
 * child the switcher happens to be showing. So there is nothing child-specific
 * here and nothing to duplicate: only the gate differs, because a school that
 * has turned `parent_chat` off must not be handing a family a message box.
 *
 * Kept deliberately as a copy of `/my/chat` rather than a shared component: the
 * `actions` bag is a long, exact contract, and the two pages are checked against
 * it by the compiler. When that bag grows, both pages fail to build — which is
 * how this one learned about reactions.
 */

export default async function ParentChatPage() {
  const session = await requireParentPage('parent_chat');
  const supabase = await createClient();
  const [conversations, blockedProfileIds, contactLabels] = await Promise.all([
    listConversations(supabase, session.userId),
    getBlockedProfileIds(supabase, session.userId),
    /* Who each of these people is to THIS family — "Class teacher · LKG A",
       "Principal". A short definer RPC beside two much heavier reads, so it
       costs no wall clock. See `listParentContactLabels` for why it is not
       folded into `listConversations`. */
    listParentContactLabels(supabase),
  ]);

  /*
   * No `PageHeader`, for the same reason the staff chat page has none:
   * `ChatWorkspace` sizes itself to `100dvh` minus the shell's chrome, so a
   * title block above it pushes the whole messenger off the bottom of the
   * screen and the page grows a scrollbar it should never have. The
   * conversation list names itself and the thread header names who you are
   * talking to; the heading was saying nothing the screen did not already say.
   */
  return (
    <>
      <ChatWorkspace
        currentProfileId={session.userId}
        schoolId={session.schoolId}
        initialBlockedProfileIds={blockedProfileIds}
        initialConversations={conversations}
        /* Three bare names and a thread header reading "Staff" is what this
           replaces: the one word that is true of everybody in the building,
           on the screen a family opens to reach one particular person. */
        contactLabels={contactLabels}
        /*
         * Every capability a family's messenger withholds — Send-later, voice
         * notes, saved replies, Block, "Delete conversation", groups,
         * broadcasts — and the curated recipient picker it gets instead.
         *
         * These used to be nine literals written out right here. They are now
         * one exported object, `PARENT_CHAT_CAPABILITIES`, which carries the
         * reasoning for each one and is typed off `ChatWorkspace`'s own props
         * so a new withholding flag cannot be added there without this portal
         * answering for it. Two other surfaces render a family's messenger —
         * the student portal and the mobile app — and both had drifted from
         * this list while it lived in one page's body.
         *
         * Nothing overrides it below. If this page ever has to differ from the
         * family set, write that prop AFTER the spread and say why there.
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
          /* The other half of `curatedContacts`: this family's own escalation
             path (`chat_parent_directory`, 0404) and not `searchContacts`,
             which is every active profile in the school. The flag says how to
             draw the list, this says what is in it — see
             PARENT_CHAT_CAPABILITIES. */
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
