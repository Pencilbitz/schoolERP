import type { Metadata } from 'next';

import { requirePage } from '@/lib/auth/session';
import { CHAT_SENSITIVE_EVENTS } from '@/features/chat/activity-catalogue';
import {
  CHAT_ACTIVITY_DIGEST_LIMIT,
  chatActivityActors,
  chatActivityDigest,
  chatActivityEventTypes,
  conversationLabels,
  listChatActivity,
} from '@/features/chat/activity-log-queries';
import { ChatActivityWorkspace } from './chat-activity-workspace';
import { ALL, chatActivityFiltersFrom, parseChatActivityQuery } from './query';

export const metadata: Metadata = { title: 'Chat activity' };

export default async function ChatActivityPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage('audit_logs');
  const params = await searchParams;

  const flat: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params)) {
    flat[key] = Array.isArray(value) ? value[0] : value;
  }

  const query = parseChatActivityQuery(flat);

  /**
   * Three of the five queries do not depend on anything, so they leave now.
   *
   * The trail pair DOES depend on one of them — an AREA or the "worth a second
   * look" switch is expanded into the event types actually present, which only
   * `chatActivityEventTypes()` knows. That costs a second wave, and only when
   * one of those two is set: with neither (the normal case) the type list is
   * never awaited before the filters are built, so all five go out together.
   */
  const typesPromise = chatActivityEventTypes();
  const actorsPromise = chatActivityActors();
  const conversationsPromise = conversationLabels();

  const needsTypes = query.area !== ALL || query.sensitive;
  const filters = chatActivityFiltersFrom(
    query,
    needsTypes ? await typesPromise : [],
    CHAT_SENSITIVE_EVENTS,
  );

  const [activity, digest, eventTypes, actors, conversations] = await Promise.all([
    listChatActivity(filters),
    chatActivityDigest(filters),
    typesPromise,
    actorsPromise,
    conversationsPromise,
  ]);

  return (
    <ChatActivityWorkspace
      activity={activity}
      digest={digest}
      digestCapped={digest.length >= CHAT_ACTIVITY_DIGEST_LIMIT}
      eventTypes={eventTypes}
      actors={actors}
      conversations={conversations}
      query={query}
    />
  );
}
