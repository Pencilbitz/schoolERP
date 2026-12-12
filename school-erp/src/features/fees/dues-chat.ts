import 'server-only';

import { createClient } from '@/lib/supabase/server';

/**
 * A fee reminder as a message in the family's own chat thread.
 *
 * ── Why this is not `chat/actions.ts` ──────────────────────────────────────
 * Those are server ACTIONS: each re-authorises its caller with
 * `requirePage('communication_chat')` and revalidates the chat screen. This is
 * called forty times inside one already-authorised fee action, from a page that
 * is not the chat screen — so going through them would re-read the session per
 * family and refresh a route nobody is looking at. The authorisation that
 * matters happens once, in `sendDuesReminders`, and the safeguarding rule that
 * decides who may be messaged at all lives where it always did: inside
 * `find_or_create_conversation` (0111), which this calls.
 *
 * ── Why the caller's own session and not the service role ──────────────────
 * The message must come FROM somebody. A parent who reads "₹250 is due" in a
 * thread replies to it within the minute, and a reply has to arrive in a real
 * person's inbox — so the sender is the clerk who pressed Send, the thread is
 * theirs, and the RPC's audience check applies to them exactly as it would if
 * they had typed it themselves. An admin-client insert would post from nobody
 * into a conversation with no second participant to answer.
 */
export async function postDuesChat(
  schoolId: string,
  senderId: string | null,
  profileIds: string[],
  body: string,
): Promise<{ status: 'sent' | 'failed' | 'skipped'; detail: string }> {
  /**
   * No sender, no message.
   *
   * `sender_id` is NOT NULL on `messages` and every read of a thread renders
   * the sender's name beside the bubble. A reminder posted by nobody is not a
   * degraded reminder, it is a broken row — so the one caller that could
   * produce it (a scheduled sweep with no session) is refused here rather than
   * at the database.
   */
  if (!senderId) {
    return {
      status: 'skipped',
      detail: 'A chat message needs a person to send it, and this run has none.',
    };
  }

  if (profileIds.length === 0) {
    return {
      status: 'skipped',
      detail: 'No one in this family has an activated portal login.',
    };
  }

  const supabase = await createClient();

  let posted = 0;
  const problems: string[] = [];

  for (const profileId of profileIds) {
    const { data: conversationId, error: openError } = await supabase.rpc(
      'find_or_create_conversation',
      { p_other_profile_id: profileId },
    );

    if (openError || !conversationId) {
      // The RPC raises a sentence — "That person is not part of this school",
      // "At least one participant must be a staff member" — and it is the only
      // thing that explains why one parent could be messaged and the next could
      // not. See [[rpc-messages-are-swallowed]]: reading `.message` here is what
      // gets it as far as the toast.
      problems.push(openError?.message ?? 'That conversation could not be opened.');
      continue;
    }

    /**
     * A blocked thread is skipped, not forced.
     *
     * A parent who has blocked the office has said something, and a fee
     * reminder is not the message that gets to override it — the insert would
     * be refused by RLS anyway, and reporting it as a failure would put a red
     * number in front of a clerk with nothing they can do about it.
     */
    const { data: blocked } = await supabase.rpc('chat_conversation_send_blocked', {
      p_conversation_id: conversationId as string,
    });

    if (blocked) {
      problems.push('Messaging is blocked between you and one of these parents.');
      continue;
    }

    const { error: sendError } = await supabase.from('messages').insert({
      school_id: schoolId,
      conversation_id: conversationId as string,
      sender_id: senderId,
      body,
    });

    if (sendError) problems.push(sendError.message);
    else posted += 1;
  }

  if (posted > 0) {
    return {
      status: 'sent',
      // Counted per thread here and reported as one outcome by the caller — the
      // detail is where "both parents" survives, since the tally deliberately
      // says one family reached rather than two messages sent.
      detail: posted === 1 ? 'Posted to the family’s chat.' : `Posted to ${posted} chat threads.`,
    };
  }

  return {
    status: 'failed',
    detail: problems[0] ?? 'The chat message could not be posted.',
  };
}
